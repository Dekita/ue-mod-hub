/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/mods/nexus.ts
* 
* Pure helpers that build safe Nexus Mods links and handle Nexus file content.
* 
*/
import type { NexusFile } from '@shared/types';
import { decodeEntities } from '@/components/safe/entities';

const SLUG = /^[a-z0-9-]{1,80}$/i;

/** Mod page on nexusmods.com. `slug` must be the managed game's own (trusted) slug. */
export function nexusModUrl(slug: string, modId: number): string | null {
    if (!SLUG.test(slug) || !Number.isInteger(modId) || modId <= 0) return null;
    return `https://www.nexusmods.com/${slug}/mods/${modId}`;
}

/**
 * Files tab of a mod with one file highlighted and the "Mod manager download" flow requested.
 * Free accounts click that button there; the nxm:// link then opens in the app.
 */
export function nexusFileUrl(slug: string, modId: number, fileId: number): string | null {
    const base = nexusModUrl(slug, modId);
    if (!base || !Number.isInteger(fileId) || fileId <= 0) return null;
    return `${base}?tab=files&file_id=${fileId}&nmm=1`;
}

/**
 * Recognises a mod id typed into search: "1234", "#1234" or a nexusmods.com mod URL
 * (optionally for a specific game slug). Returns null for normal search text.
 */
export function parseModReference(text: string, slug?: string | null): number | null {
    const value = text.trim();
    const plain = /^#?(\d{1,9})$/.exec(value);
    if (plain) {
        const id = Number(plain[1]);
        return id > 0 ? id : null;
    }
    const url = /^(?:https?:\/\/)?(?:www\.)?nexusmods\.com\/([a-z0-9-]+)\/mods\/(\d{1,9})(?:[/?#].*)?$/i.exec(value);
    if (!url) return null;
    if (slug && url[1]?.toLowerCase() !== slug.toLowerCase()) return null;
    const id = Number(url[2]);
    return id > 0 ? id : null;
}

const FILE_CATEGORY_ORDER: readonly NexusFile['category'][] = ['main', 'update', 'optional', 'miscellaneous', 'old', 'archived', 'other'];

/** Files grouped by category in display order; newest first inside a group. Empty groups are left out. */
export function groupFiles(files: readonly NexusFile[]): { category: NexusFile['category']; files: NexusFile[] }[] {
    return FILE_CATEGORY_ORDER.map((category) => ({
        category,
        files: files
            .filter((f) => f.category === category)
            .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || (b.uploadedAt ?? '').localeCompare(a.uploadedAt ?? '') || b.fileId - a.fileId),
    })).filter((group) => group.files.length > 0);
}

/**
 * The files to list: archived files are out of date, so they only show when the user already has
 * that exact file (installed or in the download cache).
 */
export function listedFiles(files: readonly NexusFile[], hasFile: (fileId: number) => boolean): NexusFile[] {
    return files.filter((f) => f.category !== 'archived' || hasFile(f.fileId));
}

/** The file a "quick install" should pick: the primary main file, else the newest main file. */
export function primaryFile(files: readonly NexusFile[]): NexusFile | null {
    return groupFiles(files).find((g) => g.category === 'main')?.files[0] ?? null;
}

/** Longest HTML read; the rest is cut. */
export const MAX_HTML_LENGTH = 100_000;

/*
 * The three steps below were patterns with `[^>]*` in them (`<[^>]*>` and the like). On text full of
 * `<` with no `>` each `<` was scanned to the end again, which is quadratic and froze the window,
 * so the end of a tag is now looked up by hand. Their output is the same.
 */

/** Removes `<script>…</script>` and `<style>…</style>` with what is inside. An opener without its closer stays (stripTags takes the tag). */
function dropBlocks(html: string): string {
    const opener = /<\s*(script|style)/gi;
    const closers = { script: /<\s*\/\s*script\s*>/gi, style: /<\s*\/\s*style\s*>/gi };
    // A closer not found from one place is not found from any later one.
    const unclosed = new Set<string>();
    let out = '';
    let cursor = 0;
    let match: RegExpExecArray | null;
    while (unclosed.size < 2 && (match = opener.exec(html)) !== null) {
        const name = (match[1] ?? '').toLowerCase() as keyof typeof closers;
        if (unclosed.has(name)) continue;
        const openEnd = html.indexOf('>', opener.lastIndex);
        if (openEnd === -1) break;
        const closer = closers[name];
        closer.lastIndex = openEnd + 1;
        if (closer.exec(html) === null) {
            unclosed.add(name);
            continue;
        }
        out += html.slice(cursor, match.index);
        cursor = closer.lastIndex;
        opener.lastIndex = cursor;
    }
    return out + html.slice(cursor);
}

/** Replaces every tag that starts with `start` (up to its `>`) with `replacement`. */
function replaceOpenTags(html: string, start: RegExp, replacement: string): string {
    let out = '';
    let cursor = 0;
    let match: RegExpExecArray | null;
    start.lastIndex = 0;
    while ((match = start.exec(html)) !== null) {
        const end = html.indexOf('>', start.lastIndex);
        if (end === -1) break;
        out += html.slice(cursor, match.index) + replacement;
        cursor = end + 1;
        start.lastIndex = cursor;
    }
    return out + html.slice(cursor);
}

/** Removes everything from a `<` to the next `>`. */
function stripTags(html: string): string {
    let out = '';
    let cursor = 0;
    for (;;) {
        const open = html.indexOf('<', cursor);
        if (open === -1) break;
        const close = html.indexOf('>', open + 1);
        if (close === -1) break;
        out += html.slice(cursor, open);
        cursor = close + 1;
    }
    return out + html.slice(cursor);
}

/**
 * Turns UNTRUSTED changelog HTML into plain text lines (list items get a bullet). The result is
 * only ever rendered as text, so no markup survives.
 */
export function htmlToText(html: string | null | undefined): string {
    if (!html) return '';
    const text = stripTags(
        replaceOpenTags(dropBlocks(html.slice(0, MAX_HTML_LENGTH)), /<\s*li/gi, '\n• ').replace(/<\s*(br|\/p|\/div|\/li|\/ul|\/ol|\/h[1-6])\s*\/?>/gi, '\n'),
    );
    return decodeEntities(text)
        .split('\n')
        .map((line) => line.replace(/\s+/g, ' ').trim())
        .filter(Boolean)
        .join('\n');
}
