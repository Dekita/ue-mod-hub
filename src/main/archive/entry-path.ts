/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/archive/entry-path.ts
* 
* Validates and normalizes raw archive entry paths and rejects unsafe or link entries.
* 
*/
import { AppError } from '@shared/errors';
import type { ArchiveEntry } from '@shared/types';
import { WINDOWS_INVALID_CHARS, isWindowsReservedName } from '../base/file-names';

export type EntryPathCheck = { ok: true; path: string } | { ok: false; reason: string };

/** A raw entry as reported by an archive backend, before validation. */
export interface RawEntry {
    path: string;
    isDirectory: boolean;
    sizeBytes: number;
    /** Entry is a symbolic/hard link (Unix mode or reparse attribute). */
    isLink?: boolean;
}


function checkSegment(segment: string, windows: boolean): string | null {
    if (segment === '..') return 'contains a ".." segment';
    if (!windows) return null;
    if (WINDOWS_INVALID_CHARS.test(segment)) return 'contains characters that are invalid on Windows';
    if (/[. ]$/.test(segment)) return 'has a name ending in a dot or space';
    if (isWindowsReservedName(segment)) return `uses the reserved device name "${segment.split('.')[0]?.trimEnd() ?? ''}"`;
    return null;
}

/**
 * Validates one archive entry path and returns it normalised (forward slashes, no "." or empty
 * segments, no trailing slash). Anything that could escape the extraction folder is refused.
 */
export function checkEntryPath(raw: string, platform: NodeJS.Platform = process.platform): EntryPathCheck {
    if (raw.includes('\0')) return { ok: false, reason: 'contains a NUL character' };
    const path = raw.replace(/\\/g, '/');
    if (path.startsWith('/')) return { ok: false, reason: 'is an absolute path' };
    if (/^[a-zA-Z]:/.test(path)) return { ok: false, reason: 'has a drive letter' };
    const windows = platform === 'win32';
    const segments: string[] = [];
    for (const segment of path.split('/')) {
        if (segment === '' || segment === '.') continue;
        const problem = checkSegment(segment, windows);
        if (problem) return { ok: false, reason: problem };
        segments.push(segment);
    }
    if (segments.length === 0) return { ok: false, reason: 'is empty' };
    return { ok: true, path: segments.join('/') };
}

/**
 * Validates and normalises a backend listing: rejects unsafe entries (ARCHIVE_UNSAFE), marks
 * directories with a trailing "/", adds missing parent directories and sorts the result.
 */
export function normalizeEntries(raw: readonly RawEntry[], platform: NodeJS.Platform = process.platform): ArchiveEntry[] {
    const files = new Map<string, ArchiveEntry>();
    const dirs = new Set<string>();
    // Windows paths are case-insensitive: "a/X.pak" and "a/x.pak" would extract onto one file.
    const fold = platform === 'win32' ? (p: string): string => p.toLowerCase() : (p: string): string => p;
    const fileKeys = new Map<string, string>();
    for (const entry of raw) {
        const checked = checkEntryPath(entry.path, platform);
        if (!checked.ok) throw new AppError('ARCHIVE_UNSAFE', `The archive contains an unsafe entry that ${checked.reason}: ${entry.path}`);
        if (entry.isLink) throw new AppError('ARCHIVE_UNSAFE', `The archive contains a link, which is not allowed: ${entry.path}`);
        const parts = checked.path.split('/');
        const parentCount = entry.isDirectory ? parts.length : parts.length - 1;
        for (let i = 1; i <= parentCount; i++) dirs.add(`${parts.slice(0, i).join('/')}/`);
        if (entry.isDirectory) continue;
        const key = fold(checked.path);
        const earlier = fileKeys.get(key);
        if (earlier !== undefined && earlier !== checked.path) {
            throw new AppError('ARCHIVE_INVALID', `The archive has two files whose names differ only in case: ${earlier} and ${checked.path}`);
        }
        fileKeys.set(key, checked.path);
        files.set(checked.path, { path: checked.path, isDirectory: false, sizeBytes: Math.max(0, entry.sizeBytes) });
    }
    const dirKeys = new Set([...dirs].map(fold));
    for (const file of files.keys()) {
        if (dirKeys.has(fold(`${file}/`))) throw new AppError('ARCHIVE_INVALID', `The archive has a file and a folder with the same name: ${file}`);
    }
    const result: ArchiveEntry[] = [...files.values()];
    for (const dir of dirs) result.push({ path: dir, isDirectory: true, sizeBytes: 0 });
    return result.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
