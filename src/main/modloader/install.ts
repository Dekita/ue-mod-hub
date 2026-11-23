import { readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { AppError } from '@shared/errors';
import type { ModloaderSpec } from '@shared/types';
import type { Core, JobContext, ResolvedGame } from '../core';
import { buildGamePaths } from '../games/validate';
import { updateIni } from './ini';
import { Placement } from './place';
import { emptyRecord, isInside, readRecord, writeRecord } from './record';
import { requireHttps, resolveModloaderSource } from './source';

const PATCH_MAX_BYTES = 10 * 1024 * 1024;

async function fileExists(path: string): Promise<boolean> {
    try {
        return (await stat(path)).isFile();
    } catch {
        return false;
    }
}

/** With `stripArchiveRoot`, a single wrapping folder in the archive is skipped. */
async function contentRoot(extractDir: string, strip: boolean, ctx: JobContext): Promise<string> {
    if (!strip) return extractDir;
    const entries = await readdir(extractDir, { withFileTypes: true });
    const only = entries.length === 1 ? entries[0] : undefined;
    if (only?.isDirectory()) return join(extractDir, only.name);
    ctx.log('Archive has no single root folder to strip; installing it as is', 'warn');
    return extractDir;
}

async function applySettings(game: ResolvedGame, spec: ModloaderSpec, ctx: JobContext): Promise<void> {
    const entries = Object.entries(spec.settings);
    if (entries.length === 0) return;
    const paths = await buildGamePaths(game.paths.root, game.platform, game.target);
    const iniPath = join(paths.ue4ssRoot, 'UE4SS-settings.ini');
    let text: string;
    try {
        text = await readFile(iniPath, 'utf8');
    } catch {
        ctx.log('UE4SS-settings.ini not found; default settings were not applied', 'warn');
        return;
    }
    await writeFile(iniPath, updateIni(text, spec.settings), 'utf8');
    for (const [key, value] of entries) ctx.log(`Set ${key} = ${String(value)}`);
}

async function applyPatches(core: Core, game: ResolvedGame, spec: ModloaderSpec, placement: Placement, stagingDir: string, ctx: JobContext): Promise<void> {
    let index = 0;
    for (const [relativePath, url] of Object.entries(spec.patches)) {
        ctx.throwIfCancelled();
        const parsed = requireHttps(url, 'A UE4SS patch');
        const dest = resolve(game.paths.root, relativePath);
        if (!isInside(game.paths.root, dest)) throw new AppError('ARCHIVE_UNSAFE', `Patch target is outside the game folder: ${relativePath}`);
        const temp = join(stagingDir, 'patches', String(index++));
        ctx.log(`Patching ${relativePath}`);
        await core.downloads.toFile(parsed.toString(), temp, { signal: ctx.signal, maxBytes: PATCH_MAX_BYTES });
        await placement.placeFile(temp, dest);
    }
}

/**
 * Downloads (or reuses the cached archive), extracts into a staging dir, copies into the game's
 * binaries folder, applies settings and patches, and records the placed files. Any failure rolls
 * back what was placed. The caller must have removed a previous recorded install.
 */
export async function installModloader(core: Core, game: ResolvedGame, spec: ModloaderSpec, ctx: JobContext): Promise<void> {
    const root = game.paths.root;
    ctx.progress(null, 'Finding UE4SS download');
    const source = await resolveModloaderSource(spec, core.downloads, ctx.signal);
    ctx.log(`UE4SS ${source.version} (${spec.channel})`);

    const archive = join(core.settings.get().cacheDir, 'modloader', source.fileName);
    if (await fileExists(archive)) {
        ctx.log(`Using cached ${source.fileName}`);
    } else {
        ctx.log(`Downloading ${source.url}`);
        await core.downloads.toFile(source.url, archive, {
            signal: ctx.signal,
            onProgress: ({ receivedBytes, totalBytes }) => {
                const mb = (n: number) => (n / 1_048_576).toFixed(1);
                ctx.progress(totalBytes ? (receivedBytes / totalBytes) * 0.6 : null, `Downloading ${mb(receivedBytes)}${totalBytes ? ` / ${mb(totalBytes)}` : ''} MB`);
            },
        });
    }
    ctx.throwIfCancelled();

    const stagingDir = join(core.paths.tempDir, `modloader-${ctx.jobId}`);
    const extractDir = join(stagingDir, 'extract');
    const placement = new Placement(root, join(stagingDir, 'backup'));
    try {
        await rm(stagingDir, { recursive: true, force: true });
        ctx.progress(0.6, 'Extracting');
        try {
            await core.archives.extract(archive, extractDir, { signal: ctx.signal, onProgress: (f) => ctx.progress(0.6 + f * 0.15, 'Extracting') });
        } catch (error) {
            // A damaged cached download would fail every retry; drop it so the next attempt downloads again.
            if (AppError.from(error).code === 'ARCHIVE_INVALID') await rm(archive, { force: true });
            throw error;
        }
        ctx.throwIfCancelled();

        ctx.progress(0.8, 'Copying files');
        await placement.placeTree(await contentRoot(extractDir, spec.stripArchiveRoot ?? false, ctx), game.paths.binaries, ctx.signal);
        ctx.log(`Copied ${placement.files.size} file(s) into ${game.paths.binaries}`);

        ctx.progress(0.9, 'Applying settings');
        await applySettings(game, spec, ctx);
        await applyPatches(core, game, spec, placement, stagingDir, ctx);
        ctx.throwIfCancelled();

        const record = (await readRecord(root)) ?? emptyRecord();
        record.loader = {
            kind: 'ue4ss',
            channel: spec.channel,
            installedVersion: source.version,
            installedAt: new Date().toISOString(),
            ...placement.result(),
        };
        await writeRecord(root, record);
        ctx.progress(1, 'Installed');
        ctx.log('UE4SS installed');
    } catch (error) {
        ctx.log('Install failed; removing the files that were placed', 'warn');
        await placement.rollback();
        throw error;
    } finally {
        await rm(stagingDir, { recursive: true, force: true }).catch(() => undefined);
    }
}
