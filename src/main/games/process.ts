import { spawn } from 'node:child_process';
import { AppError } from '@shared/errors';
import { runProgram } from './detect';
import type { RunProgram } from './detect';

/** Parses `tasklist /FO CSV /NH` output into lower-cased image names. */
export function parseTasklist(output: string): Set<string> {
    const names = new Set<string>();
    for (const line of output.split(/\r?\n/)) {
        const match = /^"([^"]+)"/.exec(line.trim());
        if (match?.[1]) names.add(match[1].toLowerCase());
    }
    return names;
}

/** Image names currently running, or null when that cannot be determined (non-Windows, tasklist failed). */
export async function runningImageNames(run: RunProgram = runProgram, platform: NodeJS.Platform = process.platform): Promise<Set<string> | null> {
    if (platform !== 'win32') return null;
    try {
        return parseTasklist(await run('tasklist', ['/FO', 'CSV', '/NH']));
    } catch {
        return null;
    }
}

/** Starts an exe detached from the app (it keeps running when the app quits). */
export function spawnDetached(exe: string, cwd: string): Promise<void> {
    return new Promise((resolvePromise, reject) => {
        let child;
        try {
            child = spawn(exe, [], { cwd, detached: true, stdio: 'ignore', windowsHide: false });
        } catch (error) {
            reject(new AppError('IO', `Could not start ${exe}`, { cause: error }));
            return;
        }
        child.once('error', (error) => reject(new AppError('IO', `Could not start the game: ${error.message}`, { cause: error })));
        child.once('spawn', () => {
            child.unref();
            resolvePromise();
        });
    });
}
