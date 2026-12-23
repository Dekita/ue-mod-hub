/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/nexus/map.ts
* 
* Maps raw Nexus API data to app types and passes on only https links.
* 
*/
import { cleanSummary, cleanVersion, decodeEntities } from '@shared/text';
import type { NexusAccount, NexusFile, NexusMod } from '@shared/types';
import type { RawFile, RawMod, RawUser } from './schemas';
import { httpsOrNull } from '../base/values';

export { httpsOrNull };

export function modPageUrl(gameSlug: string, modId: number): string {
    return `https://www.nexusmods.com/${gameSlug}/mods/${modId}`;
}

/** Only https links are passed on; anything else (javascript:, http:, garbage) becomes null. */
export function secondsToIso(seconds: number | null | undefined): string | null {
    if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return null;
    const date = new Date(seconds * 1000);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function count(value: number | null | undefined): number {
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

export function mapAccount(raw: RawUser): NexusAccount {
    return {
        userId: raw.user_id,
        name: raw.name,
        isPremium: raw.is_premium === true,
        isSupporter: raw.is_supporter === true,
        avatarUrl: httpsOrNull(raw.profile_url),
    };
}

const STATIC_PICTURE = /^https:\/\/staticdelivery\.nexusmods\.com\/mods\/(\d+)\/images\/(\d+)\/([^/?#]+)$/;

/**
 * The thumbnails Nexus serves next to a v1 `picture_url` (which is the full-size picture): the
 * small one in `…/images/thumbnails/<mod>/<file>`, and its blurred copy on images.nexusmods.com,
 * filed under the mod id's first two digits. Null for pictures stored anywhere else.
 */
export function thumbnailsFor(pictureUrl: string | null): { thumbnailUrl: string | null; blurredThumbnailUrl: string | null } {
    const match = pictureUrl ? STATIC_PICTURE.exec(pictureUrl) : null;
    if (!match) return { thumbnailUrl: null, blurredThumbnailUrl: null };
    const [, game, mod, file] = match as unknown as [string, string, string, string];
    return {
        thumbnailUrl: `https://staticdelivery.nexusmods.com/mods/${game}/images/thumbnails/${mod}/${file}`,
        blurredThumbnailUrl: mod.length >= 2 ? `https://images.nexusmods.com/mod-images/${game}/tb/med/${mod.slice(0, 2)}/${mod}/${file}` : null,
    };
}

export function mapMod(raw: RawMod, gameSlug: string): NexusMod {
    const available = raw.available ?? (raw.status ? raw.status === 'published' : true);
    const pictureUrl = httpsOrNull(raw.picture_url);
    return {
        modId: raw.mod_id,
        gameSlug,
        name: decodeEntities(raw.name ?? `Mod ${raw.mod_id}`),
        summary: cleanSummary(raw.summary),
        description: raw.description ?? null,
        pictureUrl,
        ...thumbnailsFor(pictureUrl),
        category: null,
        version: cleanVersion(raw.version),
        author: raw.author ?? '',
        uploaderName: raw.uploaded_by ?? raw.author ?? '',
        uploaderProfileUrl: httpsOrNull(raw.uploaded_users_profile_url),
        downloads: count(raw.mod_downloads),
        uniqueDownloads: count(raw.mod_unique_downloads),
        endorsements: count(raw.endorsement_count),
        createdAt: secondsToIso(raw.created_timestamp),
        updatedAt: secondsToIso(raw.updated_timestamp),
        available,
        adult: raw.contains_adult_content === true,
        url: modPageUrl(gameSlug, raw.mod_id),
    };
}

const CATEGORIES: Record<string, NexusFile['category']> = {
    MAIN: 'main',
    UPDATE: 'update',
    OPTIONAL: 'optional',
    OLD_VERSION: 'old',
    MISCELLANEOUS: 'miscellaneous',
    ARCHIVED: 'archived',
};

function sizeBytes(raw: RawFile): number {
    if (typeof raw.size_in_bytes === 'number' && raw.size_in_bytes > 0) return Math.floor(raw.size_in_bytes);
    // `size` and `size_kb` are both KiB in v1.
    const kib = raw.size_kb ?? raw.size;
    return typeof kib === 'number' && kib > 0 ? Math.floor(kib * 1024) : 0;
}

export function mapFile(raw: RawFile): NexusFile {
    return {
        fileId: raw.file_id,
        name: raw.name ?? raw.file_name ?? `File ${raw.file_id}`,
        fileName: raw.file_name ?? '',
        version: cleanVersion(raw.version ?? raw.mod_version),
        category: CATEGORIES[(raw.category_name ?? '').toUpperCase()] ?? 'other',
        isPrimary: raw.is_primary === true,
        sizeBytes: sizeBytes(raw),
        uploadedAt: secondsToIso(raw.uploaded_timestamp),
        description: raw.description ?? '',
        changelogHtml: raw.changelog_html ?? null,
    };
}
