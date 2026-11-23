import { spawn } from 'node:child_process';
import { path7za } from '7zip-bin';
import { AppError } from '@shared/errors';
import type { RawEntry } from './entry-path';

const MAX_STDERR = 16_384;

/** The bundled 7za binary; inside a packaged app it lives in app.asar.unpacked. */
export function sevenZipBinary(): string {
    return path7za.includes('app.asar') && !path7za.includes('app.asar.unpacked')
        ? path7za.replace('app.asar', 'app.asar.unpacked')
        : path7za;
}

export type SevenZipType = 'zip' | '7z';

interface RunOptions {
    signal?: AbortSignal;
    onStdout?: (chunk: string) => void;
    collectStdout?: boolean;
}

interface RunResult {
    code: number | null;
    stdout: string;
    stderr: string;
}

/** Runs 7za with an argument array (never through a shell). Rejects CANCELLED when aborted. */
function run7z(args: string[], options: RunOptions): Promise<RunResult> {
    return new Promise((resolve, reject) => {
        if (options.signal?.aborted) return reject(new AppError('CANCELLED', 'Cancelled'));
        const child = spawn(sevenZipBinary(), args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], shell: false });
        let stdout = '';
        let stderr = '';
        let cancelled = false;
        const onAbort = (): void => {
            cancelled = true;
            child.kill();
        };
        options.signal?.addEventListener('abort', onAbort, { once: true });
        child.stdout.setEncoding('utf8');
        child.stderr.setEncoding('utf8');
        child.stdout.on('data', (chunk: string) => {
            if (options.collectStdout) stdout += chunk;
            options.onStdout?.(chunk);
        });
        child.stderr.on('data', (chunk: string) => {
            if (stderr.length < MAX_STDERR) stderr += chunk;
        });
        child.on('error', (error) => {
            options.signal?.removeEventListener('abort', onAbort);
            reject(new AppError('INTERNAL', 'Could not start the archive tool', { cause: error }));
        });
        child.on('close', (code) => {
            options.signal?.removeEventListener('abort', onAbort);
            if (cancelled) return reject(new AppError('CANCELLED', 'Cancelled'));
            resolve({ code, stdout, stderr });
        });
    });
}

function describeFailure(stderr: string): string {
    if (/wrong password|encrypted/i.test(stderr)) return 'The archive is password protected';
    if (/cannot open the file as|is not archive/i.test(stderr)) return 'The file is not a valid archive or is damaged';
    if (/unexpected end|data error|crc failed|headers error/i.test(stderr)) return 'The archive is damaged or incomplete';
    return 'The archive could not be read';
}

/** Parses `7za l -slt -ba` output into raw entries. */
export function parseSltListing(stdout: string): RawEntry[] {
    const entries: RawEntry[] = [];
    for (const block of stdout.split(/\r?\n\s*\r?\n/)) {
        const fields = new Map<string, string>();
        for (const line of block.split(/\r?\n/)) {
            const index = line.indexOf(' = ');
            if (index > 0) fields.set(line.slice(0, index).trim(), line.slice(index + 3));
            else if (line.endsWith(' =')) fields.set(line.slice(0, -2).trim(), '');
        }
        const path = fields.get('Path');
        if (path === undefined || path === '') continue;
        const attributes = fields.get('Attributes') ?? '';
        const [windowsAttributes = '', unixMode = ''] = attributes.split(' ');
        const isDirectory = fields.get('Folder') === '+' || windowsAttributes.includes('D') || unixMode.startsWith('d');
        const isLink = unixMode.startsWith('l');
        const size = Number.parseInt(fields.get('Size') ?? '0', 10);
        entries.push({ path, isDirectory, isLink, sizeBytes: Number.isFinite(size) ? size : 0 });
    }
    return entries;
}

// -p with no value supplies an empty password, so encrypted archives fail instead of prompting.
const COMMON_SWITCHES = ['-sccUTF-8', '-p'];

export async function list7z(archivePath: string, type: SevenZipType, signal?: AbortSignal): Promise<RawEntry[]> {
    const result = await run7z(['l', '-slt', '-ba', `-t${type}`, ...COMMON_SWITCHES, '--', archivePath], { signal, collectStdout: true });
    if (result.code !== 0) throw new AppError('ARCHIVE_INVALID', describeFailure(result.stderr));
    return parseSltListing(result.stdout);
}

export async function extract7z(
    archivePath: string,
    type: SevenZipType,
    destDir: string,
    options: { signal?: AbortSignal; onProgress?: (fraction: number) => void },
): Promise<void> {
    const onStdout = options.onProgress
        ? (chunk: string): void => {
              const matches = [...chunk.matchAll(/(\d{1,3})%/g)];
              const last = matches.at(-1)?.[1];
              if (last !== undefined) options.onProgress?.(Math.min(100, Number(last)) / 100);
          }
        : undefined;
    const args = ['x', '-y', '-aoa', '-bso0', '-bsp1', `-t${type}`, ...COMMON_SWITCHES, `-o${destDir}`, '--', archivePath];
    const result = await run7z(args, { signal: options.signal, onStdout });
    if (result.code !== 0) throw new AppError('ARCHIVE_INVALID', describeFailure(result.stderr));
}
