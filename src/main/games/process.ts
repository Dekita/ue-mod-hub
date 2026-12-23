/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/games/process.ts
* 
* Finds which game processes are running: Windows tasklist output, or on Linux the command lines
* in /proc (a Proton game is a Wine process whose command line holds the Windows exe path).
* 
*/
import { spawn } from 'node:child_process';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { AppError } from '@shared/errors';
import { runProgram, systemTool } from './detect';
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

/** Lower-cased exe names in one /proc/<pid>/cmdline (NUL-separated; Wine paths may use \ or /). */
export function exeNamesInCmdline(cmdline: string): string[] {
    const names: string[] = [];
    for (const arg of cmdline.split('\0')) {
        const name = arg.slice(Math.max(arg.lastIndexOf('/'), arg.lastIndexOf('\\')) + 1).toLowerCase();
        if (name.endsWith('.exe')) names.push(name);
    }
    return names;
}

/** Exe names of every running process the user can see under `procDir` (Linux). */
export async function linuxRunningExeNames(procDir = '/proc'): Promise<Set<string>> {
    const names = new Set<string>();
    const pids = (await readdir(procDir)).filter((name) => /^\d+$/.test(name));
    await Promise.all(
        pids.map(async (pid) => {
            try {
                for (const name of exeNamesInCmdline(await readFile(join(procDir, pid, 'cmdline'), 'utf8'))) names.add(name);
            } catch {
                // the process ended, or belongs to someone else
            }
        }),
    );
    return names;
}

/** Image names currently running, or null when that cannot be determined (other systems, tasklist failed). */
export async function runningImageNames(run: RunProgram = runProgram, platform: NodeJS.Platform = process.platform, procDir?: string): Promise<Set<string> | null> {
    if (platform === 'linux') return linuxRunningExeNames(procDir).catch(() => null);
    if (platform !== 'win32') return null;
    try {
        return parseTasklist(await run(systemTool('tasklist'), ['/FO', 'CSV', '/NH']));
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
