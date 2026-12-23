/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/shell/NxmModDialog.tsx
*
* The prompt for an nxm link to a mod file: which mod and file, the game it goes into, and Install.
*
*/
import { useState } from 'react';
import type { NxmRequest } from '@shared/types';
import { BlockButton, Checkbox, Facts, Frame, Inset, Skeleton } from '@/components/ui';
import { PlainText } from '@/components/safe';
import { GameArt } from '@/components/game/GameArt';
import { gameDisplayName } from '@/components/game/labels';
import { skipToken, useCommandMutation, useCommandQuery, useGames } from '@/data';
import { nexusImageUrl } from '@/lib/safe-url';
import { formatBytes } from '@/lib/format';
import { useI18n } from '@/i18n';
import { isAddOnCategory } from '@/components/mods/install-context';
import { ModRequirements } from '@/components/mods/ModRequirements';
import { toastJobStarted } from './activity-toast';
import { NxmDialogShell, useNxmConfigInstall, useNxmLink } from './NxmDialogShell';

export function NxmModDialog({ request, waiting }: { request: NxmRequest; waiting: number }) {
    const { t, locale } = useI18n();
    const { close, cancel: onCancel, started, failed } = useNxmLink(request);
    const game = (useGames().data ?? []).find((g) => g.id === request.gameId) ?? null;
    const target = game ? { gameId: game.id, modId: request.modId } : skipToken;
    const mod = useCommandQuery('nexus.mod', target, { retry: false });
    const files = useCommandQuery('nexus.files', target, { retry: false });
    const file = files.data?.find((f) => f.fileId === request.fileId);
    const installedMods = useCommandQuery('mods.list', game ? { gameId: game.id } : skipToken).data;
    // Another main file of this mod is installed: by default this one replaces it, or it can go next to it.
    const mainFile = installedMods?.find((m) => m.key === `nexus:${request.modId}`);
    const thisInstalled = installedMods?.some((m) => m.nexus?.modId === request.modId && m.nexus.fileId === request.fileId);
    const offerAlongside = Boolean(mainFile && file && !thisInstalled && !isAddOnCategory(file.category));
    const [alongside, setAlongside] = useState(false);

    const install = useCommandMutation('mods.installNexus', {
        onSuccess: () => {
            toastJobStarted(t, t('nxm.started'));
            started();
        },
        onError: failed,
    });
    // No managed game for the link: it may be a game config (Nexus did not list the file's contents).
    const asConfig = useNxmConfigInstall(request.token, close, failed);


    const picture = mod.data?.pictureUrl ? nexusImageUrl(mod.data.pictureUrl) : null;

    return (
        <NxmDialogShell
            title={t('nxm.title')}
            description={t('nxm.body')}
            waiting={waiting}
            // While the link's file is being fetched and looked at too: Esc, a press outside or the ✕
            // would tell main the link is not wanted, and it is used up.
            busy={install.isPending || asConfig.isPending}
            onCancel={onCancel}
            actions={
                <>
                    {!game ? (
                        <BlockButton
                            size="md"
                            tooltip={t('tips.configs.import')}
                            title={t('configs.nxm.asConfig')}
                            subtitle={t('configs.nxm.asConfigSub')}
                            loading={asConfig.isPending}
                            onClick={() => asConfig.mutate()}
                        />
                    ) : null}
                    <BlockButton
                        size="md"
                        variant="accent"
                        title={t('nxm.install')}
                        subtitle={game ? t('nxm.installSub', { game: gameDisplayName(game, t) }) : t('nxm.installNoGame')}
                        disabled={!game || !game.valid}
                        loading={install.isPending}
                        onClick={() =>
                            game && install.mutate({ gameId: game.id, modId: request.modId, fileId: request.fileId, nxmToken: request.token, alongside: offerAlongside && alongside ? true : undefined })
                        }
                    />
                </>
            }
        >
            <div className="flex flex-col gap-4">
                <div className="flex gap-4">
                    {picture ? (
                        <Frame src={picture} referrerPolicy="no-referrer" frameClassName="m-[3px] h-20 w-36 shrink-0" />
                    ) : (
                        <span className="umh-frame m-[3px] h-20 w-36 shrink-0 bg-inset" />
                    )}
                    <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
                        <span className="sr-only">{t('nxm.mod')}</span>
                        <div className="min-w-0 text-[1rem] leading-tight font-extrabold text-name">
                            {mod.isLoading ? <Skeleton className="h-5 w-40" /> : <PlainText text={mod.data?.name ?? t('common.modNumber', { id: request.modId })} lines={2} />}
                        </div>
                        {mod.data ? <PlainText as="p" text={mod.data.author || mod.data.uploaderName} lines={1} className="text-xs text-muted" /> : null}
                        <span className="sr-only">{t('nxm.file')}</span>
                        <div className="mt-1 min-w-0">
                            {files.isLoading ? (
                                <Skeleton className="h-5 w-48" />
                            ) : file ? (
                                <Facts
                                    parts={[<PlainText key="name" text={file.name} className="font-bold text-text" />, file.version ? t('app.version', { version: file.version }) : null, formatBytes(file.sizeBytes, locale)]}
                                />
                            ) : (
                                <span className="text-muted">{t('nxm.unknownFile', { id: request.fileId })}</span>
                            )}
                        </div>
                    </div>
                </div>
                <div>
                    <div className="mb-1.5 font-bold text-heading">{t('nxm.game')}</div>
                    {game ? (
                        <Inset className="flex items-center gap-3 px-3 py-2">
                            <GameArt gameKey={game.gameKey} name={game.name} className="h-[30px] w-[54px] shrink-0 rounded-[4px] border-2 border-edge" />
                            <span className="font-semibold">{gameDisplayName(game, t)}</span>
                        </Inset>
                    ) : (
                        <Inset className="border-warning-ink px-3.5 py-3">
                            <p className="font-bold text-warning-ink">{t('nxm.noGame', { slug: request.gameSlug })}</p>
                            <p className="mt-0.5 text-sm text-muted">{t('nxm.noGameHint')}</p>
                        </Inset>
                    )}
                </div>
                {game ? <ModRequirements gameId={game.id} modId={request.modId} onlyMissing /> : null}
                {offerAlongside && mainFile ? (
                    <label className="flex cursor-pointer items-start gap-3">
                        <Checkbox checked={alongside} onCheckedChange={(v) => setAlongside(v === true)} className="mt-0.5" disabled={install.isPending} />
                        <span>
                            <span className="block font-bold text-heading">{t('nxm.alongside')}</span>
                            <span className="block text-sm text-muted">
                                <PlainText text={t('nxm.alongsideHint', { name: mainFile.name, version: mainFile.version || '?' })} />
                            </span>
                        </span>
                    </label>
                ) : null}
                <p className="text-sm text-muted">{t('nxm.warn')}</p>
            </div>
        </NxmDialogShell>
    );
}
