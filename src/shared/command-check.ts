/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/shared/command-check.ts
*
* The checks every command call passes before its handler runs: it is a command of the contract,
* it has a handler, and its arguments match the command's schema. Main's router (main/ipc.ts) and
* the browser mock (renderer lib/mock-api.ts) both use this, so a call main would refuse is
* refused in the mock with the same error.
*
*/
import { commandArgs } from './contract';
import type { CommandName } from './contract';
import { AppError } from './errors';

/**
 * The command's name and its validated arguments (unknown keys are an error: the schemas are
 * strict). Throws INVALID_ARGS for a name that is not a command of the contract (inherited names
 * such as `__proto__` or `toString` included) or for arguments that do not match, and UNSUPPORTED
 * for a command without a handler.
 */
export function checkCommand(command: unknown, rawArgs: unknown, hasHandler: (name: CommandName) => boolean): { name: CommandName; args: unknown } {
    if (typeof command !== 'string' || !Object.hasOwn(commandArgs, command)) {
        throw new AppError('INVALID_ARGS', 'Unknown command');
    }
    const name = command as CommandName;
    if (!hasHandler(name)) throw new AppError('UNSUPPORTED', `Command not available: ${name}`);
    const parsed = commandArgs[name].safeParse(rawArgs);
    if (!parsed.success) {
        throw new AppError('INVALID_ARGS', `Invalid arguments for ${name}: ${parsed.error.issues[0]?.message ?? 'invalid'}`);
    }
    return { name, args: parsed.data };
}
