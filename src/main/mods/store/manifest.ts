/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/store/manifest.ts
* 
* Reads and writes the per-game manifest of installed mods, importing the old app's config once.
* 
* Per-game record of installed mods: `<game root>/uemodhub.json`.
* Validated on read, written atomically. On first use the old app's `palhub.config.json` is
* imported (read-only; the legacy file is never modified).
*
* A manifest that does not validate is never thrown away: reading keeps every record that is
* still valid and reports the rest, reading never changes the file, and the first write after
* that keeps a copy of the damaged file next to it.
* 
*/
import { statSync } from 'node:fs';
import { readFile, rename, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { z } from 'zod';
import { MOD_KEY_PATTERN, installTargetSchema } from '@shared/contract';
import { AppError } from '@shared/errors';
import { leavesBase } from '../../base/fs-paths';
import type { Logger } from '../../core';
import { checkEntryPath } from '../../archive/entry-path';
import { toSlash } from '@shared/rel-path';
import { writeFileAtomic } from '../../base/atomic-write';
import { backupUnlessValid, readJsonFile } from '../../base/json-file';
import { isRecord } from '../../base/values';
import { localKey, nameFromFileName, nexusKey } from './keys';
import type { InstallLayout } from '../plan/layout';
import type { ResolvedTarget } from '../plan/rule-engine';
import { LEGACY_CONFIG_FILE, LEGACY_IMPORTED_FILE, MANIFEST_FILE, legacyConfigPath } from '../../game-files/app-files';


export const relPath = z
    .string()
    .min(1)
    .max(1024)
    .refine((p) => {
        const checked = checkEntryPath(p);
        return checked.ok && checked.path === p;
    }, 'must be a safe relative path');

const resolvedTargetSchema = installTargetSchema.exclude(['auto']);

export const fileRecordSchema = z.object({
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
    /**
     * Set when the file belonged to another mod that the user chose to install over: that mod's key
     * and its record of the file. When the original is put back and that mod is still installed and
     * on, the file is its again.
     */
    owner: z.object({ key: z.string().regex(MOD_KEY_PATTERN), file: fileRecordSchema }).optional(),
});

export const modRecordSchema = z.object({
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
    /** Steam build id of the game when this archive was first installed (kept on re-enable and repair). */
    gameBuild: z.string().max(40).nullable().default(null),
    pictureUrl: z.string().max(2048).nullable(),
    summary: z.string().max(4000).nullable(),
    files: z.array(fileRecordSchema),
    backups: z.array(backupRecordSchema),
    /** Disabled, with its files kept in the app's folder in the game (see parkDir), so turning it on needs no archive. */
    parked: z.boolean().optional(),
    /** The user chose to install over files the hub already manages (another mod's or a mod loader's); by default they are skipped. */
    overwriteManaged: z.boolean().optional(),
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

/**
 * Whether the manifest file itself can be believed: 'ok' when it validates, 'missing' when there is
 * none, 'damaged' when it is there but does not validate (`readManifest` then returns only the records
 * that could be kept, so a record that is absent from it proves nothing).
 */
export async function manifestFileState(gameRoot: string): Promise<'ok' | 'missing' | 'damaged'> {
    const read = await readJsonFile(manifestPath(gameRoot), manifestSchema);
    return read.kind === 'invalid' ? 'damaged' : read.kind;
}

/** Schema version this app writes and reads. */
export const MANIFEST_VERSION = 1;

/** Called with a sentence for the user when the manifest on disk could not be read in full. */
export type ManifestProblemReport = (problem: string) => void;

/**
 * What can be kept of a manifest that did not validate: every mod record that is valid on its own.
 * Throws UNSUPPORTED for a manifest of a newer schema version: its records may mean something this
 * version does not know, so it is neither read as empty nor changed.
 */
export function salvageManifest(raw: unknown): { manifest: Manifest; dropped: string[] } {
    const manifest = emptyManifest();
    if (!isRecord(raw)) return { manifest, dropped: [] };
    if (typeof raw['version'] === 'number' && raw['version'] > MANIFEST_VERSION) {
        throw new AppError('UNSUPPORTED', "This game's mod list was written by a newer version of the app. Update the app to manage this game's mods.");
    }
    const dropped: string[] = [];
    const keys = new Set<string>();
    for (const [index, entry] of (Array.isArray(raw['mods']) ? raw['mods'] : []).entries()) {
        const parsed = modRecordSchema.safeParse(entry);
        if (parsed.success && !keys.has(parsed.data.key)) {
            keys.add(parsed.data.key);
            manifest.mods.push(parsed.data);
            continue;
        }
        const name = isRecord(entry) && typeof entry['name'] === 'string' && entry['name'].trim() ? entry['name'].trim().slice(0, 80) : `entry ${index + 1}`;
        dropped.push(name);
    }
    return { manifest, dropped };
}

/**
 * Reads the manifest. Without one, imports the legacy config (nothing is written until the next
 * change, which then renames the legacy file, see writeManifest).
 *
 * A manifest that does not validate is read record by record: valid records are kept, the others
 * are dropped (logged, and passed to `report` for the user). The file itself is left as it is;
 * `writeManifest` keeps a copy of it before the next change replaces it. A manifest written by a
 * newer version of the app throws UNSUPPORTED.
 */
export async function readManifest(gameRoot: string, layout: InstallLayout, logger: Logger, now = new Date(), report?: ManifestProblemReport): Promise<Manifest> {
    const path = manifestPath(gameRoot);
    const current = await readJsonFile(path, manifestSchema);
    if (current.kind === 'ok') return current.value;
    if (current.kind === 'invalid') {
        // A read error (locked, no access) is not a corrupt manifest.
        if ((current.error as NodeJS.ErrnoException | null)?.code) throw current.error;
        let raw: unknown = null;
        try {
            raw = JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
        } catch (error) {
            if ((error as NodeJS.ErrnoException | null)?.code) throw error;
            // not JSON at all: nothing in it can be kept
        }
        const { manifest, dropped } = salvageManifest(raw);
        const lost =
            dropped.length > 0
                ? `${dropped.length} mod(s) in it could not be read and are no longer managed: ${dropped.slice(0, 5).join(', ')}${dropped.length > 5 ? ', …' : ''}.`
                : manifest.mods.length === 0
                  ? 'Nothing in it could be read, so its mods are no longer managed.'
                  : 'Its mods were all read.';
        logger.warn(`mod manifest ${path} is damaged; kept ${manifest.mods.length} record(s), dropped ${dropped.length}${dropped.length > 0 ? ` (${dropped.join(', ')})` : ''}`);
        report?.(`The mod list of this game (${MANIFEST_FILE}) is damaged. ${lost} A copy of the damaged file is kept beside it when the list is next changed.`);
        return manifest;
    }
    // The renamed copy too: a manifest the user deleted is rebuilt from what the old app installed.
    const legacyPath = await legacyConfigPath(gameRoot);
    if (!legacyPath) return emptyManifest();
    const legacy = await readJsonFile(legacyPath, z.unknown());
    if (legacy.kind === 'invalid' && (legacy.error as NodeJS.ErrnoException | null)?.code) throw legacy.error;
    if (legacy.kind !== 'ok') return emptyManifest();
    // The old app recorded no install time; its config file's age is the closest stable stand-in.
    now = await stat(legacyPath).then((info) => info.mtime, () => now);
    return importLegacyConfig(legacy.value, gameRoot, layout, now);
}

/**
 * Writes the manifest. When the file being replaced does not validate, a copy of it is kept as
 * `<manifest>.corrupt-<time>` first.
 * The first write after importing the old app's palhub.config.json renames
 * that file to palhub.config.json.imported, so it is plain that it is no longer used (the old
 * app would not read it either). Its UE4SS section is still read from there (modloader/record.ts).
 */
export async function writeManifest(gameRoot: string, manifest: Manifest): Promise<void> {
    const valid = manifestSchema.parse(manifest);
    // A damaged manifest (read record by record, see readManifest) is kept beside the new one.
    await backupUnlessValid(manifestPath(gameRoot), manifestSchema);
    await writeFileAtomic(manifestPath(gameRoot), `${JSON.stringify(valid, null, 4)}\n`);
    const legacy = join(gameRoot, LEGACY_CONFIG_FILE);
    // A file the game holds open or a read-only folder only leaves the old name; nothing is lost.
    if (await stat(legacy).then((info) => info.isFile(), () => false)) await rename(legacy, join(gameRoot, LEGACY_IMPORTED_FILE)).catch(() => undefined);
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
        if (!leavesBase(rel)) return toSlash(rel);
    }
    const first = mod.entries?.[0] ?? '';
    const project = layout.dirs.projectRoot;
    if (first === `${layout.projectRoot}/`) return '';
    if (first === 'Binaries/' || first === 'Content/') return project;
    if (first === 'Win64/' || first === 'WinGDK/') return layout.dirs.binaries;
    if (first === 'Mods/') return legacyLoaderBase(mod, gameRoot, layout);
    if (first === 'Movies/' || first === 'Splash/' || first === 'Paks/') return layout.dirs.content;
    if (first === 'LogicMods/') return layout.dirs.paks;
    return layout.dirs.pakMods;
}

/**
 * The folder the `Mods/` entries of an old-app mod are under. UE4SS has kept its mods in two places
 * (beside the game's exe, and from 3.1 on in `ue4ss/` there), and the folder in use now need not be
 * the one the old app installed into: the entries are recorded where their files are, so that they
 * are moved from there (relocate.ts) rather than looked for where they never were. With no file in
 * either place it is the folder in use.
 */
function legacyLoaderBase(mod: LegacyMod, gameRoot: string, layout: InstallLayout): string {
    const current = toSlash(dirname(layout.dirs.ue4ssMods));
    const flat = layout.platformBinaries;
    const nested = `${flat}/ue4ss`;
    const other = current.toLowerCase() === flat.toLowerCase() ? nested : current.toLowerCase() === nested.toLowerCase() ? flat : null;
    const file = mod.entries?.find((entry) => !entry.endsWith('/'));
    if (other === null || file === undefined) return current;
    const has = (base: string): boolean => {
        try {
            return statSync(resolve(gameRoot, ...`${base}/${file}`.split('/'))).isFile();
        } catch {
            return false;
        }
    };
    return !has(current) && has(other) ? other : current;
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
        gameBuild: null,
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
        // One Nexus mod is one record ("nexus:123-2" is not a valid key): later duplicates are dropped.
        if (record.source === 'nexus' && keys.has(key)) return;
        for (let n = 2; keys.has(key); n++) key = `${record.key.slice(0, 120)}-${n}`;
        keys.add(key);
        manifest.mods.push({ ...record, key });
    };
    for (const [id, raw] of Object.entries(parsed.data.mods ?? {})) add(legacyRecord(id, raw, false, gameRoot, layout, now));
    for (const [id, raw] of Object.entries(parsed.data.local_mods ?? {})) add(legacyRecord(id, raw, true, gameRoot, layout, now));
    return manifest;
}
