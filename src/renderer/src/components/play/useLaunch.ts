/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/play/useLaunch.ts
* 
* Hook that launches the game, with or without mods, and reports progress and errors.
* 
*/
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { ManagedGame } from '@shared/types';
import { toast } from '@/components/ui';
import { gameDisplayName } from '@/components/game/labels';
import { useCommandMutation, useJobs } from '@/data';
import { errorMessage } from '@/lib/api';
import { useI18n } from '@/i18n';
import { launchErrorKind, launchState } from './launch-state';
import type { LaunchState } from './launch-state';
import { activityAction } from '@/components/shell/activity-toast';

/** How long the buttons stay in "Starting…" after a successful launch, so a second click can't start the game twice. */
const STARTING_MS = 8000;

export interface LaunchControls extends LaunchState {
    launch: (vanilla: boolean) => void;
    /** Which button is busy, for its spinner. */
    pendingMode: 'mods' | 'vanilla' | null;
}

/** games.launch with double-fire protection and friendly GAME_INVALID / BUSY handling. */
export function useLaunch(game: ManagedGame): LaunchControls {
    const { t } = useI18n();
    const navigate = useNavigate();
    const jobs = useJobs();
    const [starting, setStarting] = useState<{ gameId: string; vanilla: boolean } | null>(null);
    const isServer = game.variant === 'server';

    const mutation = useCommandMutation('games.launch', {
        errorToast: false,
        onSuccess: (_result, { gameId, vanilla }) => {
            setStarting({ gameId, vanilla: !!vanilla });
            toast.success(isServer ? t('play.launch.serverStarting', { game: game.name }) : t('play.launch.starting', { game: gameDisplayName(game, t) }), {
                description: vanilla ? t('play.launch.vanillaToast') : undefined,
            });
        },
        onError: (error) => {
            const kind = launchErrorKind(error);
            if (kind === 'invalid') {
                toast.error(t('play.launch.invalidError', { game: gameDisplayName(game, t) }), {
                    description: t('play.launch.invalidErrorHint'),
                    action: { label: t('play.openGameSettings'), onClick: () => void navigate('/settings/games') },
                });
            } else if (kind === 'busy') {
                toast.warning(t('play.launch.busyError'), {
                    description: errorMessage(error),
                    action: activityAction(t),
                });
            } else {
                toast.error(t('play.launch.failed', { game: gameDisplayName(game, t) }), { description: errorMessage(error) });
            }
        },
    });

    useEffect(() => {
        if (!starting) return;
        const timer = window.setTimeout(() => setStarting(null), STARTING_MS);
        return () => window.clearTimeout(timer);
    }, [starting]);

    const pendingHere = mutation.isPending && mutation.variables?.gameId === game.id;
    const startingHere = starting?.gameId === game.id;
    const state = launchState({ game, jobs: jobs.data ?? [], pending: pendingHere, starting: startingHere });
    const busyVanilla = pendingHere ? !!mutation.variables?.vanilla : startingHere ? starting.vanilla : null;

    return {
        ...state,
        pendingMode: busyVanilla === null ? null : busyVanilla ? 'vanilla' : 'mods',
        launch: (vanilla) => {
            if (state.disabled) return;
            mutation.mutate(vanilla ? { gameId: game.id, vanilla: true } : { gameId: game.id });
        },
    };
}
