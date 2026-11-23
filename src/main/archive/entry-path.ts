import { AppError } from '@shared/errors';
import type { ArchiveEntry } from '@shared/types';

export type EntryPathCheck = { ok: true; path: string } | { ok: false; reason: string };

/** A raw entry as reported by an archive backend, before validation. */
export interface RawEntry {
    path: string;
    isDirectory: boolean;
    sizeBytes: number;
    /** Entry is a symbolic/hard link (Unix mode or reparse attribute). */
    isLink?: boolean;
}

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)$/i;
const WINDOWS_INVALID_CHARS = /[<>:"|?*\u0000-\u001f]/;

function checkSegment(segment: string, windows: boolean): string | null {
    if (segment === '..') return 'contains a ".." segment';
    if (!windows) return null;
    if (WINDOWS_INVALID_CHARS.test(segment)) return 'contains characters that are invalid on Windows';
    if (/[. ]$/.test(segment)) return 'has a name ending in a dot or space';
    const stem = segment.split('.')[0]?.trimEnd() ?? '';
    if (WINDOWS_RESERVED.test(stem)) return `uses the reserved device name "${stem}"`;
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
    for (const entry of raw) {
        const checked = checkEntryPath(entry.path, platform);
        if (!checked.ok) throw new AppError('ARCHIVE_UNSAFE', `The archive contains an unsafe entry that ${checked.reason}: ${entry.path}`);
        if (entry.isLink) throw new AppError('ARCHIVE_UNSAFE', `The archive contains a link, which is not allowed: ${entry.path}`);
        const parts = checked.path.split('/');
        const parentCount = entry.isDirectory ? parts.length : parts.length - 1;
        for (let i = 1; i <= parentCount; i++) dirs.add(`${parts.slice(0, i).join('/')}/`);
        if (!entry.isDirectory) files.set(checked.path, { path: checked.path, isDirectory: false, sizeBytes: Math.max(0, entry.sizeBytes) });
    }
    for (const file of files.keys()) {
        if (dirs.has(`${file}/`)) throw new AppError('ARCHIVE_INVALID', `The archive has a file and a folder with the same name: ${file}`);
    }
    const result: ArchiveEntry[] = [...files.values()];
    for (const dir of dirs) result.push({ path: dir, isDirectory: true, sizeBytes: 0 });
    return result.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
