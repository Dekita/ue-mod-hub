/**
 * Per-game record of installed mods: `<game root>/uemodhub.json`.
 * Validated on read, written atomically. On first use the old app's `palhub.config.json` is
 * imported (read-only; the legacy file is never modified).
 */
import { readFile, rename, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { z } from 'zod';
import { installTargetSchema } from '@shared/contract';
import type { Logger } from '../core';
import { checkEntryPath } from '../archive/entry-path';
import { toSlash, writeFileAtomic } from './fsutil';
import { MOD_KEY_PATTERN, localKey, nameFromFileName, nexusKey } from './keys';
import type { InstallLayout, ResolvedTarget } from './rules';

export const MANIFEST_FILE = 'uemodhub.json';
export const LEGACY_CONFIG_FILE = 'palhub.config.json';

const relPath = z
    .string()
    .min(1)
    .max(1024)
    .refine((p) => {
        const checked = checkEntryPath(p);
        return checked.ok && checked.path === p;
    }, 'must be a safe relative path');

const resolvedTargetSchema = installTargetSchema.exclude(['auto']);

const fileRecordSchema = z.object({
    path: relPath,
    /** Null for files imported from the old app (unknown at import time). */
    size: z.number().int().nonnegative().nullable(),
    sha1: z
        .string()
        .regex(/^[0-9a-f]{40}$/)
        .nullable(),
});

const backupRecordSchema = z.object({
    /** Game file that was overwritten. */
    path: relPath,
    /** Where the original is kept until the mod is removed. */
    backupPath: relPath,
});

const modRecordSchema = z.object({
    key: z.string().regex(MOD_KEY_PATTERN),
    source: z.enum(['nexus', 'local']),
    name: z.string().max(200),
    version: z.string().max(100),
    enabled: z.boolean(),
    target: resolvedTargetSchema,
    /** What the user asked for; 'auto' is re-resolved from the archive when re-installing. */
    requestedTarget: installTargetSchema.default('auto'),
    nexus: z.object({ modId: z.number().int().positive(), fileId: z.number().int().positive() }).nullable(),
    /** Archive in the cache: path relative to the cache dir (forward slashes). */
    archive: z.object({ ref: relPath, fileName: z.string().max(260) }).nullable(),
    installedAt: z.string(),
    pictureUrl: z.string().max(2048).nullable(),
    summary: z.string().max(4000).nullable(),
    files: z.array(fileRecordSchema),
    backups: z.array(backupRecordSchema),
});

const manifestSchema = z.object({
    format: z.literal('uemodhub.manifest'),
    version: z.literal(1),
    mods: z.array(modRecordSchema),
});

export type FileRecord = z.infer<typeof fileRecordSchema>;
export type BackupRecord = z.infer<typeof backupRecordSchema>;
export type ModRecord = z.infer<typeof modRecordSchema>;
export type Manifest = z.infer<typeof manifestSchema>;

export const emptyManifest = (): Manifest => ({ format: 'uemodhub.manifest', version: 1, mods: [] });

export function manifestPath(gameRoot: string): string {
    return join(gameRoot, MANIFEST_FILE);
}

async function readJson(path: string): Promise<{ found: boolean; value: unknown }> {
    let text: string;
    try {
        text = await readFile(path, 'utf8');
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { found: false, value: null };
        throw error;
    }
    try {
        return { found: true, value: JSON.parse(text.replace(/^﻿/, '')) as unknown };
    } catch {
        return { found: true, value: undefined };
    }
}

/**
 * Reads the manifest. Without one, imports the legacy config (nothing is written until the next
 * change). A corrupt manifest is moved aside so it is not silently overwritten.
 */
export async function readManifest(gameRoot: string, layout: InstallLayout, logger: Logger, now = new Date()): Promise<Manifest> {
    const path = manifestPath(gameRoot);
    const current = await readJson(path);
    if (current.found) {
        const parsed = manifestSchema.safeParse(current.value);
        if (parsed.success) return parsed.data;
        const aside = `${path}.corrupt-${now.getTime()}`;
        logger.warn(`mod manifest is invalid, moved to ${aside}`);
        await rename(path, aside).catch(() => undefined);
        return emptyManifest();
    }
    const legacyPath = join(gameRoot, LEGACY_CONFIG_FILE);
    const legacy = await readJson(legacyPath);
    if (!legacy.found || legacy.value === undefined) return emptyManifest();
    // The old app recorded no install time; its config file's age is the closest stable stand-in.
    now = await stat(legacyPath).then((info) => info.mtime, () => now);
    return importLegacyConfig(legacy.value, gameRoot, layout, now);
}

export async function writeManifest(gameRoot: string, manifest: Manifest): Promise<void> {
    const valid = manifestSchema.parse(manifest);
    await writeFileAtomic(manifestPath(gameRoot), `${JSON.stringify(valid, null, 4)}\n`);
}

// ───────────────────────────── legacy import ─────────────────────────────

const legacyModSchema = z.looseObject({
    root: z.string().nullish(),
    version: z.union([z.string(), z.number()]).nullish(),
    file_id: z.union([z.number(), z.string()]).nullish(),
    file_name: z.string().nullish(),
    entries: z.array(z.string()).nullish(),
    author: z.string().nullish(),
    description: z.string().nullish(),
    thumbnail: z.string().nullish(),
});
type LegacyMod = z.infer<typeof legacyModSchema>;

const legacyConfigSchema = z.looseObject({
    mods: z.record(z.string(), z.unknown()).nullish(),
    local_mods: z.record(z.string(), z.unknown()).nullish(),
});

/** The old app stored paths relative to `root`; without one it guessed the base from the first entry. */
function legacyBase(mod: LegacyMod, gameRoot: string, layout: InstallLayout): string {
    if (mod.root && isAbsolute(mod.root)) {
        const rel = relative(gameRoot, mod.root);
        if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) return toSlash(rel);
    }
    const first = mod.entries?.[0] ?? '';
    const project = layout.dirs.projectRoot;
    if (first === `${layout.projectRoot}/`) return '';
    if (first === 'Binaries/' || first === 'Content/') return project;
    if (first === 'Win64/' || first === 'WinGDK/') return layout.dirs.binaries;
    if (first === 'Mods/') return dirname(layout.dirs.ue4ssMods).replace(/\\/g, '/');
    if (first === 'Movies/' || first === 'Splash/' || first === 'Paks/') return layout.dirs.content;
    if (first === 'LogicMods/') return layout.dirs.paks;
    return layout.dirs.pakMods;
}

const TARGET_PRIORITY: ResolvedTarget[] = ['pakMods', 'logicMods', 'ue4ssMods', 'dnaMods', 'dnaPatches', 'movies', 'splash', 'paks', 'content', 'binaries', 'projectRoot', 'gameRoot'];

function targetForBase(base: string, layout: InstallLayout): ResolvedTarget {
    const key = base.toLowerCase();
    return TARGET_PRIORITY.find((t) => layout.dirs[t].toLowerCase() === key) ?? 'gameRoot';
}

function legacyFiles(mod: LegacyMod, base: string): FileRecord[] {
    const files: FileRecord[] = [];
    for (const entry of mod.entries ?? []) {
        if (entry.endsWith('/')) continue;
        const checked = checkEntryPath(base === '' ? entry : `${base}/${entry}`);
        if (checked.ok) files.push({ path: checked.path, size: null, sha1: null });
    }
    return files;
}

function legacyRecord(id: string, raw: unknown, local: boolean, gameRoot: string, layout: InstallLayout, now: Date): ModRecord | null {
    const parsed = legacyModSchema.safeParse(raw);
    if (!parsed.success) return null;
    const mod = parsed.data;
    const modId = Number(id);
    const fileId = Number(mod.file_id);
    if (!local && !(Number.isInteger(modId) && modId > 0)) return null;
    const base = legacyBase(mod, gameRoot, layout);
    const files = legacyFiles(mod, base);
    const fileName = mod.file_name ? (mod.file_name.split(/[\\/]/).pop() ?? '') : '';
    const archiveRef = checkEntryPath(fileName);
    return {
        key: local ? localKey(id) : nexusKey(modId),
        source: local ? 'local' : 'nexus',
        name: local ? id.slice(0, 120) : nameFromFileName(fileName, modId),
        version: mod.version === null || mod.version === undefined ? '' : String(mod.version).slice(0, 100),
        enabled: true,
        target: targetForBase(base, layout),
        requestedTarget: 'auto',
        nexus: !local && Number.isInteger(fileId) && fileId > 0 ? { modId, fileId } : null,
        // Nexus archives lived flat in the cache dir; local ones were read from wherever the user dropped them.
        archive: !local && archiveRef.ok && fileName !== '' ? { ref: archiveRef.path, fileName } : null,
        installedAt: now.toISOString(),
        pictureUrl: local && mod.thumbnail && /^https:\/\//.test(mod.thumbnail) ? mod.thumbnail : null,
        summary: local && mod.description ? mod.description.slice(0, 4000) : null,
        files,
        // The old app kept "<file>.bak" copies of movies and splash images it replaced.
        backups: files.filter((f) => /\.(bk2|bmp)$/i.test(f.path)).map((f) => ({ path: f.path, backupPath: `${f.path}.bak` })),
    };
}

/** Converts the old app's palhub.config.json (`mods` and `local_mods`; `ue4ss` is ignored). */
export function importLegacyConfig(value: unknown, gameRoot: string, layout: InstallLayout, now = new Date()): Manifest {
    const parsed = legacyConfigSchema.safeParse(value);
    const manifest = emptyManifest();
    if (!parsed.success) return manifest;
    const keys = new Set<string>();
    const add = (record: ModRecord | null): void => {
        if (!record) return;
        let key = record.key;
        for (let n = 2; keys.has(key); n++) key = `${record.key.slice(0, 120)}-${n}`;
        keys.add(key);
        manifest.mods.push({ ...record, key });
    };
    for (const [id, raw] of Object.entries(parsed.data.mods ?? {})) add(legacyRecord(id, raw, false, gameRoot, layout, now));
    for (const [id, raw] of Object.entries(parsed.data.local_mods ?? {})) add(legacyRecord(id, raw, true, gameRoot, layout, now));
    return manifest;
}
