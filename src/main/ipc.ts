import type { BrowserWindow, IpcMain, IpcMainInvokeEvent, WebContents } from 'electron';
import type { z } from 'zod';
import { COMMAND_NAMES, IPC_INVOKE_CHANNEL, commandArgs } from '@shared/contract';
import type { CommandName, CommandResult } from '@shared/contract';
import { AppError } from '@shared/errors';
import type { IpcResponse } from '@shared/errors';
import type { Logger } from './core';

export interface HandlerContext {
    sender: WebContents;
    window: BrowserWindow | null;
}

export type CommandHandler<K extends CommandName> = (
    args: z.output<(typeof commandArgs)[K]>,
    ctx: HandlerContext,
) => Promise<CommandResult<K>> | CommandResult<K>;

type AnyHandler = (args: unknown, ctx: HandlerContext) => unknown;

/**
 * Routes the single invoke channel to typed, validated command handlers.
 * Unknown commands, untrusted senders and invalid arguments are rejected before any handler runs.
 */
export class IpcRouter {
    private readonly handlers = new Map<CommandName, AnyHandler>();

    constructor(
        private readonly logger: Logger,
        private readonly isTrustedSender: (event: IpcMainInvokeEvent) => boolean,
        private readonly windowFor: (sender: WebContents) => BrowserWindow | null,
    ) {}

    handle<K extends CommandName>(command: K, handler: CommandHandler<K>): void {
        if (this.handlers.has(command)) throw new Error(`Duplicate IPC handler: ${command}`);
        this.handlers.set(command, handler as AnyHandler);
    }

    /** Commands declared in the contract that have no handler yet. */
    missing(): CommandName[] {
        return COMMAND_NAMES.filter((name) => !this.handlers.has(name));
    }

    attach(ipcMain: IpcMain): void {
        ipcMain.handle(IPC_INVOKE_CHANNEL, (event, command: unknown, args: unknown) => this.dispatch(event, command, args));
    }

    async dispatch(event: IpcMainInvokeEvent, command: unknown, rawArgs: unknown): Promise<IpcResponse<unknown>> {
        try {
            if (!this.isTrustedSender(event)) throw new AppError('FORBIDDEN', 'Untrusted sender');
            if (typeof command !== 'string' || !Object.hasOwn(commandArgs, command)) {
                throw new AppError('INVALID_ARGS', 'Unknown command');
            }
            const name = command as CommandName;
            const handler = this.handlers.get(name);
            if (!handler) throw new AppError('UNSUPPORTED', `Command not available: ${name}`);
            const parsed = commandArgs[name].safeParse(rawArgs);
            if (!parsed.success) {
                throw new AppError('INVALID_ARGS', `Invalid arguments for ${name}: ${parsed.error.issues[0]?.message ?? 'invalid'}`);
            }
            const value = await handler(parsed.data, { sender: event.sender, window: this.windowFor(event.sender) });
            return { ok: true, value };
        } catch (error) {
            const appError = AppError.from(error);
            if (appError.code === 'INTERNAL') this.logger.error(`command ${String(command)} failed`, error);
            return { ok: false, error: appError.toJSON() };
        }
    }
}
