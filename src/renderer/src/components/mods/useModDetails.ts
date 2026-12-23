/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/mods/useModDetails.ts
*
* What the details dialog shows about one Nexus mod, from whichever source has it: the v3 gallery
* (`nexus.media`, key optional) always; the v1 mod (`nexus.mod`) and files with a key. Without a key
* the v3 details stand in, so a mod can be looked at before connecting Nexus; where Nexus withholds a
* mod (adult, without a key) an installed mod falls back to its own record.
*
*/
import { useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { InstalledMod, NexusImage, NexusMod } from '@shared/types';
import { toast } from '@/components/ui';
import { queryKeys, useCommandMutation, useCommandQuery } from '@/data';
import { isApiError } from '@/lib/api';
import { safeImageUrl } from '@/lib/safe-url';
import { useI18n } from '@/i18n';
import type { InstallContext } from './install-context';
import { groupFiles, htmlToText, listedFiles, nexusModUrl, primaryFile } from './nexus';

/**
 * An installed mod as a Nexus mod, from what the app stored at install: so an installed mod always
 * shows, even where Nexus withholds it (adult mods without a key, or for an account that hides them).
 */
function fromInstalled(installed: InstalledMod | undefined, gameSlug: string | null, modId: number): NexusMod | null {
    if (!installed) return null;
    const pictureUrl = safeImageUrl(installed.pictureUrl ?? '');
    return {
        modId,
        gameSlug: gameSlug ?? '',
        name: installed.name,
        summary: installed.summary ?? '',
        description: null,
        pictureUrl,
        thumbnailUrl: pictureUrl,
        blurredThumbnailUrl: null,
        category: null,
        version: installed.version,
        author: '',
        uploaderName: '',
        uploaderProfileUrl: null,
        downloads: 0,
        uniqueDownloads: 0,
        endorsements: 0,
        createdAt: null,
        updatedAt: null,
        available: true,
        adult: false,
        url: (gameSlug ? nexusModUrl(gameSlug, modId) : null) ?? '',
    };
}

/** Nexus turned the request down for want of a (working) key: the "connect Nexus" line answers it, not an error. */
export function needsKey(error: unknown): boolean {
    return isApiError(error) && (error.code === 'NEXUS_NO_KEY' || error.code === 'NEXUS_KEY_INVALID');
}

/** A gallery of one picture, for mods whose v3 gallery is not available (withheld, or failed). */
function singlePicture(mod: NexusMod | null | undefined): NexusImage[] {
    if (!mod?.pictureUrl) return [];
    return [
        {
            url: mod.pictureUrl,
            thumbUrl: mod.thumbnailUrl ?? mod.pictureUrl,
            largeUrl: mod.pictureUrl,
            blurredThumbUrl: mod.blurredThumbnailUrl,
            blurredLargeUrl: mod.blurredThumbnailUrl,
            title: '',
            before: null,
        },
    ];
}

export function useModDetails(ctx: InstallContext, modId: number, summary: NexusMod | null | undefined, picked: number) {
    const { t } = useI18n();
    const { game } = ctx;
    const queryClient = useQueryClient();
    const args = { gameId: game.id, modId };
    const mod = useCommandQuery('nexus.mod', args, { enabled: ctx.hasKey });
    const media = useCommandQuery('nexus.media', args, { retry: 1 });
    // The file list needs the key; without one the Files tab says so and the footer offers to connect.
    const files = useCommandQuery('nexus.files', args, { enabled: ctx.hasKey });

    // Keyed by what was asked for, not by the mod on screen: stepping to another mod while a refresh
    // runs must not file its answer under that mod.
    const refreshMod = useCommandMutation('nexus.mod', {
        onSuccess: (data, asked) => queryClient.setQueryData(queryKeys.command('nexus.mod', { gameId: asked.gameId, modId: asked.modId }), data),
    });
    const refreshFiles = useCommandMutation('nexus.files', {
        onSuccess: (data, asked) => queryClient.setQueryData(queryKeys.command('nexus.files', { gameId: asked.gameId, modId: asked.modId }), data),
    });
    const refreshing = refreshMod.isPending || refreshFiles.isPending;
    const onRefresh = async () => {
        const jobs: Promise<unknown>[] = [media.refetch()];
        if (ctx.hasKey) jobs.push(refreshFiles.mutateAsync({ ...args, refresh: true }), refreshMod.mutateAsync({ ...args, refresh: true }));
        const results = await Promise.allSettled(jobs);
        if (results.every((r) => r.status === 'fulfilled')) toast.success(t('mods.details.refreshed'));
    };

    const installed = ctx.installed.get(modId);
    // The v1 mod (with a key) has the summary and dates; the v3 details stand in without one, and an
    // installed mod's own record when Nexus withholds both (adult mods without a key).
    const nexusData = mod.data ?? media.data?.details ?? summary ?? null;
    const settled = !mod.isLoading && !media.isLoading;
    const data = nexusData ?? (settled ? fromInstalled(installed, game.nexusSlug, modId) : null);
    const loading = !data && (mod.isLoading || media.isLoading);
    const failed = !data && (ctx.hasKey ? mod.isError : media.isError || (media.isSuccess && !media.data.details));
    // Adult mods only reach the app when the user's Nexus account shows them, except one opened
    // directly (link, id, tracked, requirement): v1 sends those regardless, so when Nexus withholds
    // the mod's v3 page from this account, its pictures and description stay hidden. An installed
    // mod was chosen by the user already.
    const withheld = media.isSuccess && media.data?.details === null;
    const hidden = Boolean(data?.adult) && withheld && !installed;
    const installedFile = installed ? files.data?.find((f) => f.fileId === installed.nexus?.fileId) : undefined;
    const pageUrl = game.nexusSlug ? nexusModUrl(game.nexusSlug, modId) : null;
    const fileList = files.data;
    const installedHere = ctx.installedFiles.get(modId);
    const ordered = useMemo(
        () =>
            groupFiles(listedFiles(fileList ?? [], (fileId) => Boolean(installedHere?.some((m) => m.nexus?.fileId === fileId)) || ctx.cached.has(`${modId}:${fileId}`))).flatMap(
                (g) => g.files,
            ),
        [fileList, installedHere, ctx.cached, modId],
    );
    const main = useMemo(() => primaryFile(fileList ?? []), [fileList]);
    const changelogs = useMemo(
        () =>
            (fileList ?? [])
                .map((file) => ({ file, text: htmlToText(file.changelogHtml) }))
                .filter((entry) => entry.text)
                .sort((a, b) => (b.file.uploadedAt ?? '').localeCompare(a.file.uploadedAt ?? '')),
        [fileList],
    );
    const gallery = useMemo(() => {
        const images = media.data?.gallery ?? [];
        return images.length > 0 || media.isLoading ? images : singlePicture(data);
    }, [media.data, media.isLoading, data]);
    const backdrop = gallery[Math.min(picked, gallery.length - 1)]?.blurredLargeUrl ?? data?.blurredThumbnailUrl ?? null;
    const category = media.data?.category ?? data?.category ?? null;
    const tags = media.data?.tags ?? [];
    const name = data?.name ?? t('common.modNumber', { id: modId });

    return {
        mod,
        media,
        files,
        installed,
        /** False when only the installed record is known: it has no author or counts. */
        fromNexus: Boolean(nexusData),
        data,
        loading,
        failed,
        hidden,
        installedFile,
        pageUrl,
        ordered,
        main,
        changelogs,
        gallery,
        backdrop,
        category,
        tags,
        name,
        refreshing,
        onRefresh,
    };
}

export type ModDetailsData = ReturnType<typeof useModDetails>;
