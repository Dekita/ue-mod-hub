/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/mods/archive-tree.ts
* 
* Turns archive entries into tree rows and totals and recognizes archive file names.
* 
*/
import type { ArchiveEntry } from '@shared/types';

export interface TreeRow {
    /** Full path inside the archive (directories without the trailing slash). */
    path: string;
    name: string;
    depth: number;
    isDirectory: boolean;
    sizeBytes: number;
    /** Why this file is skipped, or null. Directories are never marked. */
    skipped: string | null;
}

interface Node {
    name: string;
    path: string;
    isDirectory: boolean;
    sizeBytes: number;
    children: Map<string, Node>;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/**
 * Turns the flat entry list of an archive into display rows (folders first, then files, sorted by
 * name, depth-first). Folders that are only implied by file paths are created.
 */
export function archiveRows(entries: readonly ArchiveEntry[], skipped: readonly { path: string; reason: string }[] = []): TreeRow[] {
    const root: Node = { name: '', path: '', isDirectory: true, sizeBytes: 0, children: new Map() };
    for (const entry of entries) {
        const clean = entry.path.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
        if (!clean) continue;
        const parts = clean.split('/');
        let node = root;
        parts.forEach((part, index) => {
            const last = index === parts.length - 1;
            const path = parts.slice(0, index + 1).join('/');
            let child = node.children.get(part);
            if (!child) {
                child = { name: part, path, isDirectory: !last || entry.isDirectory, sizeBytes: 0, children: new Map() };
                node.children.set(part, child);
            }
            if (last && !entry.isDirectory) {
                child.isDirectory = false;
                child.sizeBytes = entry.sizeBytes;
            }
            node = child;
        });
    }
    const reasons = new Map(skipped.map((s) => [s.path.replace(/\\/g, '/').replace(/^\/+/, ''), s.reason]));
    const rows: TreeRow[] = [];
    const walk = (node: Node, depth: number) => {
        const children = [...node.children.values()].sort((a, b) => Number(b.isDirectory) - Number(a.isDirectory) || collator.compare(a.name, b.name));
        for (const child of children) {
            rows.push({
                path: child.path,
                name: child.name,
                depth,
                isDirectory: child.isDirectory,
                sizeBytes: child.sizeBytes,
                skipped: child.isDirectory ? null : (reasons.get(child.path) ?? null),
            });
            if (child.isDirectory) walk(child, depth + 1);
        }
    };
    walk(root, 0);
    return rows;
}

/** File count and total size of the files (not folders) in an archive. */
export function archiveTotals(entries: readonly ArchiveEntry[]): { files: number; bytes: number } {
    let files = 0;
    let bytes = 0;
    for (const entry of entries) {
        if (entry.isDirectory || entry.path.endsWith('/')) continue;
        files++;
        bytes += entry.sizeBytes;
    }
    return { files, bytes };
}

const ARCHIVE = /\.(zip|7z|rar)$/i;

/** True for file names the installer accepts. */
export function isArchiveName(name: string): boolean {
    return ARCHIVE.test(name.trim());
}
