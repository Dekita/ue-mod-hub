/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/shell/StartupUpdateCheck.tsx
*
* "Check for updates when the app starts" (App Options, off by default): once per start, checks the
* active game's mod loaders and (with a Nexus key) its mods for updates, and says so when any are out.
* The results land in the same cache the Installed tab reads, so its update flags show straight away;
* the message's button opens that game's Check for Updates dialog.
*
*/
import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { toast } from '@/components/ui';
import type { Settings } from '@shared/types';
import { commandQueryOptions, queryKeys, useActiveGame, useChecks, useNexusState, useSetActiveGame, useSettings } from '@/data';
import { useI18n } from '@/i18n';

export function StartupUpdateCheck() {
    const { t } = useI18n();
    const settings = useSettings().data;
    const nexus = useNexusState().data;
    const { game } = useActiveGame();
    const queryClient = useQueryClient();
    const navigate = useNavigate();
    const setCheck = useChecks((s) => s.set);
    const requestOpen = useChecks((s) => s.requestOpen);
    const setActive = useSetActiveGame();
    const done = useRef(false);

    /**
     * The message's button: the Installed tab of the game the message is about (the tab by name:
     * with no mods installed `/mods` opens Browse), with its Check for Updates dialog asked for.
     * The message stays until it is pressed, so another game may be the active one by then.
     */
    const show = async (gameId: string) => {
        const active = queryClient.getQueryData<Settings>(queryKeys.command('settings.get'))?.activeGameId;
        if (active !== gameId) {
            // No longer managed (the failed call says so): there is nothing to show.
            const switched = await setActive.mutateAsync({ gameId }).then(
                () => true,
                () => false,
            );
            if (!switched) return;
        }
        requestOpen(gameId);
        void navigate('/mods/installed');
    };
    const showRef = useRef(show);
    showRef.current = show;

    useEffect(() => {
        if (done.current || !settings || !nexus || !game) return;
        done.current = true;
        if (!settings.updates.checkGames || !game.valid) return;
        const gameId = game.id;
        void (async () => {
            const loaders = await queryClient.fetchQuery(commandQueryOptions('modloader.checkUpdates', { gameId })).catch(() => []);
            let modCount = 0;
            if (nexus.hasKey && game.installedModCount > 0) {
                const mods = await queryClient.fetchQuery(commandQueryOptions('mods.checkUpdates', { gameId })).catch(() => null);
                if (mods) {
                    // The Installed tab shows the update flags from this result without checking again.
                    setCheck('updates', gameId, true);
                    modCount = mods.length;
                }
            }
            const count = loaders.filter((l) => l.state === 'update').length + modCount;
            if (count === 0) return;
            toast.info(t('startupCheck.found', { count, game: game.name }), {
                duration: 0,
                action: {
                    label: t('startupCheck.show'),
                    onClick: () => void showRef.current(gameId),
                },
            });
        })();
    }, [settings, nexus, game, queryClient, setCheck, t]);

    return null;
}
