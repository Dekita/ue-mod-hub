/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/lists/bundle.ts
*
* A saved collection as Nexus Mods takes one: the `collection.json` Vortex reads (the same list
* the site shows), packed alone into the archive that is uploaded, and the same list again in the
* shape the API wants next to the upload.
*
* Only mods from Nexus Mods go in, each named by its page and file. The archive never holds a mod,
* only the list. A mod switched off in the collection goes in as optional: the site and Vortex
* have no "off", and optional is the closest they have to "here, but not needed". The app's own
* collection file rides along under `ueModHub`, so the app can read back the loaders and what was
* switched on and off (Vortex's schema allows keys it does not know).
*
* Nothing is guessed: an MD5, a size or a file name that is not known is left out.
*
*/
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AppError } from '@shared/errors';
import type { CollectionFile, CollectionLoader } from '@shared/types';
import { createArchive } from '../../archive/sevenzip';
import type { CollectionPayload } from '../../nexus/publish';
import { buildCollectionFile } from './collection';

/** The name Vortex looks for at the top of a collection archive. */
export const BUNDLE_JSON = 'collection.json';
/** Vortex packs its collections as .7z, so that is what installs of them have always been given. */
export const BUNDLE_ARCHIVE = 'collection.7z';
/** The site's limits for a collection's name (API v3, `CollectionManifestInfo.name`). */
export const NEXUS_COLLECTION_NAME = { min: 3, max: 36 } as const;

/** A mod going into a bundle, with what is known about its file. */
export interface BundleMod {
    modId: number;
    fileId: number;
    name: string;
    version: string;
    /** Switched on in the collection; off goes in as optional. */
    enabled: boolean;
    author?: string;
    /** Marked adult on Nexus Mods. */
    adult: boolean;
    /** Of the downloaded archive (hex), when the app has it. */
    md5?: string;
    /** Of the downloaded archive, in bytes, when the app has it or Nexus lists it. */
    sizeBytes?: number;
    /** What Nexus calls the file (its name on the Files tab, not the archive's file name). */
    logicalFilename?: string;
}

export interface BundleInput {
    /** The game's key in the app, and its name on Nexus Mods. */
    gameKey: string;
    domainName: string;
    info: { name: string; description: string; author: string; authorUrl: string; version: string };
    loaders: readonly CollectionLoader[];
    mods: readonly BundleMod[];
}

/** `collection.json` as Vortex's schema (ICollection) has it, plus the app's own block. */
export interface VortexCollection {
    info: { author: string; authorUrl: string; name: string; description: string; installInstructions: string; domainName: string };
    mods: {
        name: string;
        version: string;
        optional: boolean;
        domainName: string;
        source: { type: 'nexus'; modId: number; fileId: number; md5?: string; fileSize?: number; logicalFilename?: string; updatePolicy: 'exact'; adultContent?: boolean };
        author?: string;
    }[];
    modRules: never[];
    ueModHub: CollectionFile;
}

/** A collection is adult when any mod in it is. */
export const bundleIsAdult = (mods: readonly BundleMod[]): boolean => mods.some((mod) => mod.adult);

export function vortexCollection(input: BundleInput): VortexCollection {
    return {
        info: { author: input.info.author, authorUrl: input.info.authorUrl, name: input.info.name, description: input.info.description, installInstructions: '', domainName: input.domainName },
        mods: input.mods.map((mod) => ({
            name: mod.name,
            version: mod.version,
            optional: !mod.enabled,
            domainName: input.domainName,
            source: {
                type: 'nexus',
                modId: mod.modId,
                fileId: mod.fileId,
                ...(mod.md5 ? { md5: mod.md5 } : {}),
                ...(mod.sizeBytes ? { fileSize: mod.sizeBytes } : {}),
                ...(mod.logicalFilename ? { logicalFilename: mod.logicalFilename } : {}),
                updatePolicy: 'exact',
                ...(mod.adult ? { adultContent: true } : {}),
            },
            ...(mod.author ? { author: mod.author } : {}),
        })),
        modRules: [],
        ueModHub: buildCollectionFile(input.gameKey, {
            info: { name: input.info.name, description: input.info.description, author: input.info.author, version: input.info.version },
            loaders: [...input.loaders],
            mods: input.mods.map((mod) => ({ modId: mod.modId, fileId: mod.fileId, name: mod.name, version: mod.version, enabled: mod.enabled })),
        }),
    };
}

/**
 * The same collection as the API takes it when the draft is created (`CollectionPayload`): its
 * names with underscores and its ids as text. The file size stays out: the API counts it in
 * kilobytes where Vortex's file counts bytes, and the site knows each file's size anyway.
 */
export function collectionPayload(input: BundleInput): CollectionPayload {
    return {
        adult_content: bundleIsAdult(input.mods),
        collection_schema_id: 1,
        collection_manifest: {
            info: { author: input.info.author, author_url: input.info.authorUrl, name: input.info.name, description: input.info.description, domain_name: input.domainName },
            mods: input.mods.map((mod) => ({
                name: mod.name,
                version: mod.version,
                optional: !mod.enabled,
                domain_name: input.domainName,
                source: {
                    type: 'nexus',
                    mod_id: String(mod.modId),
                    file_id: String(mod.fileId),
                    ...(mod.md5 ? { md5: mod.md5 } : {}),
                    update_policy: 'exact',
                    ...(mod.logicalFilename ? { logical_filename: mod.logicalFilename } : {}),
                    ...(mod.adult ? { adult_content: true } : {}),
                },
                ...(mod.author ? { author: mod.author } : {}),
            })),
        },
    };
}

/** MD5 (hex) and size of a file, read as a stream. Rejects CANCELLED when the signal fires. */
export function md5OfFile(path: string, signal?: AbortSignal): Promise<{ md5: string; sizeBytes: number }> {
    return new Promise((resolve, reject) => {
        const hash = createHash('md5');
        let sizeBytes = 0;
        const stream = createReadStream(path, { signal, highWaterMark: 1024 * 1024 });
        stream.on('data', (chunk) => {
            hash.update(chunk);
            sizeBytes += chunk.length;
        });
        stream.on('error', (error) => reject(signal?.aborted ? new AppError('CANCELLED', 'Cancelled') : error));
        stream.on('end', () => resolve({ md5: hash.digest('hex'), sizeBytes }));
    });
}

/** Writes `collection.json` into `dir` (a folder of its own) and packs it alone into the archive to upload. Returns the archive's path. */
export async function writeBundle(dir: string, collection: VortexCollection): Promise<string> {
    await writeFile(join(dir, BUNDLE_JSON), `${JSON.stringify(collection, null, 2)}\n`, 'utf8');
    const archive = join(dir, BUNDLE_ARCHIVE);
    await createArchive(archive, '7z', dir, [BUNDLE_JSON]);
    return archive;
}
