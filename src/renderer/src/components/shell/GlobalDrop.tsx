/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/shell/GlobalDrop.tsx
*
* Dropping an archive anywhere on the window installs it. A game config (an archive with a
* game.json) shows what it is and asks first. A UE4SS or DNA:UE release (or a DNA part, e.g. a
* per-game profile) asks, then installs into the active game like the loader's own download. Anything
* else is a mod for the active game: the app goes to Mods and opens the install dialog, which shows
* where its files go before anything is copied.
*
*/
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { DroppedArchiveKind, ManagedGame } from '@shared/types';
import { confirm, toast } from '@/components/ui';
import { loaderShort } from '@/components/game/modloaders';
import { toastJobStarted } from './activity-toast';
import { isArchiveName } from '@/components/mods/archive-tree';
import { useConfigActions } from '@/components/game/configs/GameConfigsPanel';
import { invokeCommand, useActiveGame, useDroppedModArchive } from '@/data';
import { errorMessage } from '@/lib/api';
import { useI18n } from '@/i18n';

const isFileDrag = (e: DragEvent): boolean => Array.from(e.dataTransfer?.types ?? []).includes('Files');

type Tr = ReturnType<typeof useI18n>['t'];

/**
 * A dropped UE4SS / DNA release or DNA part: checks the active game uses that loader (and, for a
 * part, that the loader is installed and which part it is), asks, then starts the install job.
 */
async function installDroppedLoader(path: string, dropped: Extract<DroppedArchiveKind, { kind: 'loader' }>, game: ManagedGame, t: Tr): Promise<void> {
    const loader = loaderShort(t, dropped.loader);
    const status = game.modloaders.find((s) => s.kind === dropped.loader);
    if (!status) return void toast.warning(t('drop.loaderUnsupported', { loader, game: game.name }));
    const fileName = path.split(/[\\/]/).pop() ?? path;
    let part: { id: string; name: string } | undefined;
    if (dropped.part) {
        if (status.state !== 'installed') return void toast.warning(t('drop.partNeedsLoader', { loader, game: game.name }));
        const parts = status.parts ?? [];
        if (parts.length === 0) return void toast.warning(t('drop.noParts', { loader, game: game.name }));
        // The missing one when exactly one is missing, else the first (games list one part today).
        const missing = status.missingParts ?? [];
        part = missing.length === 1 ? missing[0] : parts[0];
    }
    const installed = status.state === 'installed' && !part;
    const ok = await confirm({
        title: part ? t('drop.partTitle', { part: part.name, game: game.name }) : t('drop.loaderTitle', { loader, game: game.name }),
        description: installed ? t('drop.loaderReplaces', { loader, version: status.installedVersion ?? t('modloaders.unknownVersion') }) : t('drop.loaderBody', { file: fileName }),
        confirmLabel: t('drop.loaderConfirm'),
    });
    if (!ok) return;
    try {
        await invokeCommand('modloader.installFile', { gameId: game.id, kind: dropped.loader, archivePath: path, ...(part ? { part: part.id } : {}) });
        toastJobStarted(t, t('drop.loaderStarted', { loader: part?.name ?? loader }));
    } catch (error) {
        toast.error(errorMessage(error));
    }
}

export function GlobalDrop() {
    const { t } = useI18n();
    const navigate = useNavigate();
    const { game } = useActiveGame();
    const configs = useConfigActions();
    const setModArchive = useDroppedModArchive((s) => s.set);
    const [dragging, setDragging] = useState(false);
    // Enter/leave fire for every element crossed: count them so the overlay does not flicker.
    const depth = useRef(0);
    // The latest values for the window listeners, which are added once.
    const latest = useRef({ game, importConfig: configs.importPath, t });
    latest.current = { game, importConfig: configs.importPath, t };

    useEffect(() => {
        const handle = async (path: string): Promise<void> => {
            const { game: active, importConfig, t: tr } = latest.current;
            let dropped: DroppedArchiveKind;
            try {
                dropped = await invokeCommand('gameConfigs.archiveKind', { path });
            } catch (error) {
                toast.error(errorMessage(error));
                return;
            }
            if (dropped.kind === 'config') return importConfig(path);
            if (dropped.kind === 'loader') {
                if (!active?.valid) return void toast.warning(tr(active ? 'drop.gameMissing' : 'drop.noGameLoader'));
                return installDroppedLoader(path, dropped, active, tr);
            }
            if (!active?.valid) return void toast.warning(tr(active ? 'drop.gameMissing' : 'drop.noGame'));
            setModArchive(path);
            void navigate('/mods');
        };

        const onEnter = (e: DragEvent): void => {
            if (!isFileDrag(e)) return;
            e.preventDefault();
            depth.current++;
            setDragging(true);
        };
        const onLeave = (e: DragEvent): void => {
            if (!isFileDrag(e)) return;
            depth.current = Math.max(0, depth.current - 1);
            if (depth.current === 0) setDragging(false);
        };
        const onOver = (e: DragEvent): void => {
            if (!isFileDrag(e) || !e.dataTransfer) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
        };
        const onDrop = (e: DragEvent): void => {
            if (!isFileDrag(e) || !e.dataTransfer) return;
            e.preventDefault();
            depth.current = 0;
            setDragging(false);
            const tr = latest.current.t;
            const files = Array.from(e.dataTransfer.files);
            if (files.length !== 1) return void toast.warning(tr('drop.multiple'));
            const file = files[0];
            if (!file || !isArchiveName(file.name)) return void toast.warning(tr('drop.unsupported'));
            let path = '';
            try {
                path = window.api.pathForFile(file);
            } catch {
                path = '';
            }
            if (!path) return void toast.error(tr('drop.noPath'));
            void handle(path);
        };

        window.addEventListener('dragenter', onEnter);
        window.addEventListener('dragleave', onLeave);
        window.addEventListener('dragover', onOver);
        window.addEventListener('drop', onDrop);
        return () => {
            window.removeEventListener('dragenter', onEnter);
            window.removeEventListener('dragleave', onLeave);
            window.removeEventListener('dragover', onOver);
            window.removeEventListener('drop', onDrop);
        };
    }, [navigate, setModArchive]);

    if (!dragging) return null;
    return (
        <div className="pointer-events-none fixed inset-x-0 top-[var(--titlebar-h)] bottom-0 z-[80] flex animate-fade-in bg-[color-mix(in_oklab,var(--c-body)_70%,transparent)] p-8" data-testid="global-drop">
            <div className="umh-panel flex flex-1 flex-col items-center justify-center gap-1 border-dashed text-center">
                <p className="umh-h1">{t('drop.title')}</p>
                <p className="max-w-[36rem] text-lg text-muted">{game?.valid ? t('drop.hint', { game: game.name }) : t('drop.hintNoGame')}</p>
                <p className="max-w-[36rem] text-muted">{t('drop.hintLoaders')}</p>
            </div>
        </div>
    );
}
