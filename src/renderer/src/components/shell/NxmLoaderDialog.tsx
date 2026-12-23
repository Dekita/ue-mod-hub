/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/shell/NxmLoaderDialog.tsx
*
* The prompt for an nxm link to a mod loader release ("Mod manager download" on the loader's Nexus
* page). Says which game it goes into and what is there now; nothing happens until the user confirms.
*
*/
import type { ModloaderKind, NxmRequest } from '@shared/types';
import { BlockButton, Facts, Inset, toast } from '@/components/ui';
import { GameArt } from '@/components/game/GameArt';
import { gameDisplayName } from '@/components/game/labels';
import { loaderAbout, loaderErrorText, loaderName, loaderShort, loaderStatus } from '@/components/game/modloaders';
import { errorMessage, isApiError } from '@/lib/api';
import { useCommandMutation, useGames } from '@/data';
import { useI18n } from '@/i18n';
import { toastJobStarted } from './activity-toast';
import { NxmDialogShell, useNxmLink } from './NxmDialogShell';

export function NxmLoaderDialog({ request, kind, waiting }: { request: NxmRequest; kind: ModloaderKind; waiting: number }) {
    const { t } = useI18n();
    const { cancel: onCancel, started, failed } = useNxmLink(request);
    const game = (useGames().data ?? []).find((g) => g.id === request.gameId) ?? null;
    const status = loaderStatus(game, kind);
    const name = loaderName(t, kind);
    const loader = loaderShort(t, kind);

    const install = useCommandMutation('modloader.install', {
        errorToast: false,
        onSuccess: () => {
            toastJobStarted(t, t('nxm.started'));
            started();
        },
        onError: (error) => {
            toast.error(isApiError(error) ? loaderErrorText({ code: error.code, message: error.message }, t) : errorMessage(error));
            failed();
        },
    });
    const current =
        status?.state === 'installed'
            ? [
                  { em: t('modloaders.installed') },
                  status.external ? t('modloaders.external') : (status.installedVersion ?? t('modloaders.unknownVersion')),
                  t('nxm.loader.replaces'),
              ]
            : [t('modloaders.notInstalled')];

    return (
        <NxmDialogShell
            title={game && status ? t('nxm.loader.title', { loader: name, game: gameDisplayName(game, t) }) : t('nxm.loader.titleNoGame', { loader: name })}
            description={t('nxm.loader.body')}
            waiting={waiting}
            busy={install.isPending}
            onCancel={onCancel}
            actions={
                game && status ? (
                    <BlockButton
                        size="md"
                        variant="accent"
                        title={t('nxm.loader.install', { loader })}
                        subtitle={t('nxm.loader.installSub', { game: gameDisplayName(game, t) })}
                        disabled={!game.valid}
                        loading={install.isPending}
                        onClick={() => install.mutate({ gameId: game.id, kind, nxmToken: request.token })}
                    />
                ) : null
            }
        >
            <div className="flex flex-col gap-4" data-loader={kind}>
                <div>
                    <div className="mb-1.5 font-bold text-heading">{t('nxm.loader.loader')}</div>
                    <Inset className="px-3.5 py-3">
                        <p className="text-[1rem] leading-tight font-extrabold text-name">{name}</p>
                        <p className="mt-1 text-sm">{loaderAbout(t, kind)}</p>
                        <p className="mt-1 text-xs text-muted tabular">{t('nxm.loader.file', { fileId: request.fileId, modId: request.modId })}</p>
                    </Inset>
                </div>
                <div>
                    <div className="mb-1.5 font-bold text-heading">{t('nxm.game')}</div>
                    {game && status ? (
                        <Inset className="flex items-center gap-3 px-3 py-2">
                            <GameArt gameKey={game.gameKey} name={game.name} className="h-[30px] w-[54px] shrink-0 rounded-[4px] border-2 border-edge" />
                            <div className="min-w-0">
                                <p className="font-semibold">{gameDisplayName(game, t)}</p>
                                <Facts parts={[t('nxm.loader.current', { loader }), ...current]} />
                            </div>
                        </Inset>
                    ) : (
                        <Inset className="border-warning-ink px-3.5 py-3">
                            <p className="font-bold text-warning-ink">{t('nxm.loader.noGame', { loader: name })}</p>
                            <p className="mt-0.5 text-sm text-muted">{t('nxm.loader.noGameHint')}</p>
                        </Inset>
                    )}
                </div>
                {game && status && kind === 'dna' ? <p className="text-sm">{t('modloaders.dnaInstall.body')}</p> : null}
                <p className="text-sm text-muted">{t('nxm.warn')}</p>
            </div>
        </NxmDialogShell>
    );
}
