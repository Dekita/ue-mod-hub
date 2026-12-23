/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/game/configs/GameConfigsPanel.tsx
*
* Game configs: what tells the app how a game is laid out, its art and colours. The app ships none;
* the user makes one for a game folder, or installs one someone shared (a .zip picked, dropped here,
* or sent by "Mod manager download" on Nexus Mods; dropping one anywhere is handled by GlobalDrop).
* Lists the installed configs with Edit / Export (configs the user made) / Remove.
*
*/
import { useState } from 'react';
import type { GameConfigArchiveInfo, GameConfigDownloads } from '@shared/types';
import { Badge, BlockButton, EmptyState, Inset, confirm, toast } from '@/components/ui';
import { PlainText } from '@/components/safe';
import { stripBidiControls } from '@/components/safe/entities';
import { invokeCommand, useCommandMutation, useGameCatalog, useGames } from '@/data';
import { errorMessage } from '@/lib/api';
import { useI18n } from '@/i18n';
import type { TFunction } from '@/i18n';
import { loaderShort } from '@/components/game/modloaders';
import { GameConfigEditor } from './GameConfigEditor';
import type { ConfigEditorTarget } from './GameConfigEditor';

/**
 * What the config makes the app download, replace and set once one of its mod loaders is installed, the
 * program it starts for the game and the game folders its own install rules put mod files in.
 */
function ConfigDownloads({ downloads, t }: { downloads: GameConfigDownloads; t: TFunction }) {
    const settings = downloads.settings;
    const launches = downloads.launches ?? [];
    const installTargets = downloads.installTargets ?? [];
    const none = downloads.sources.length === 0 && downloads.patches.length === 0 && settings.length === 0;
    const noneLine = none ? <p className="text-sm text-muted">{t('configs.downloads.none')}</p> : null;
    if (none && launches.length === 0 && installTargets.length === 0) return noneLine;
    const bracketed = (parts: (string | null)[]): string => {
        const said = parts.filter(Boolean);
        return said.length > 0 ? ` (${said.join(', ')})` : '';
    };
    const notes = (direct: boolean, checked: boolean): string => bracketed([direct ? t('configs.downloads.direct') : null, checked ? t('configs.downloads.checked') : null]);
    return (
        <Inset className="flex max-h-56 flex-col gap-2.5 overflow-y-auto px-3.5 py-3 text-sm">
            {noneLine}
            {downloads.sources.length > 0 ? (
                <div>
                    <p className="font-bold text-heading">{t('configs.downloads.sources')}</p>
                    <ul>
                        {downloads.sources.map((source) => (
                            <li key={`${source.loader} ${source.from} ${source.checked}`}>
                                <PlainText text={t('configs.downloads.source', { loader: loaderShort(t, source.loader), from: source.from }) + notes(source.direct, source.checked)} className="break-all text-text" />
                            </li>
                        ))}
                    </ul>
                </div>
            ) : null}
            {downloads.patches.length > 0 ? (
                <div>
                    <p className="font-bold text-heading">{t('configs.downloads.patches')}</p>
                    <ul>
                        {downloads.patches.map((patch) => (
                            <li key={`${patch.path} ${patch.from} ${patch.checked}`}>
                                <PlainText text={t('configs.downloads.patch', { path: patch.path, host: patch.from }) + notes(false, patch.checked)} className="break-all text-text" />
                            </li>
                        ))}
                    </ul>
                </div>
            ) : null}
            {settings.length > 0 ? (
                <div>
                    <p className="font-bold text-heading">{t('configs.downloads.settings')}</p>
                    <ul>
                        {settings.map((setting) => (
                            <li key={`${setting.loader} ${setting.key} ${setting.value}`}>
                                <PlainText text={t('configs.downloads.setting', { loader: loaderShort(t, setting.loader), key: setting.key, value: setting.value })} className="break-all text-text" />
                            </li>
                        ))}
                    </ul>
                </div>
            ) : null}
            {launches.length > 0 ? (
                <div>
                    <p className="font-bold text-heading">{t('configs.downloads.launches')}</p>
                    <ul>
                        {launches.map((launch) => (
                            <li key={`${launch.exe} ${launch.storeAppId} ${launch.pathPattern}`}>
                                <PlainText
                                    text={
                                        launch.exe +
                                        bracketed([
                                            launch.storeAppId ? t('configs.downloads.launchStore', { appId: launch.storeAppId }) : null,
                                            launch.pathPattern ? t('configs.downloads.launchPattern', { pattern: launch.pathPattern }) : null,
                                        ])
                                    }
                                    className="break-all text-text"
                                />
                            </li>
                        ))}
                    </ul>
                </div>
            ) : null}
            {installTargets.length > 0 ? (
                <div>
                    <p className="font-bold text-heading">{t('configs.downloads.installTargets')}</p>
                    <ul>
                        <li>
                            <PlainText text={installTargets.join(', ')} className="break-all text-text" />
                        </li>
                    </ul>
                </div>
            ) : null}
        </Inset>
    );
}

/** A config's own words (its name, its key) for a title or a sentence: without the characters that reorder what is read. */
export const configText = (text: string): string => stripBidiControls(text);

/**
 * Asks before a config is installed, on every way in (picked, dropped, sent by an nxm link): says which
 * installed config it replaces (by that config's name, not the one the archive gives itself), and lists
 * what it makes the app download, which game files it replaces and which loader settings it changes.
 */
export function confirmConfigInstall(t: TFunction, info: GameConfigArchiveInfo): Promise<boolean> {
    const incoming = configText(info.name);
    const installed = configText(info.installedName ?? info.name);
    return confirm({
        title: info.exists ? t('configs.replaceTitle', { name: installed }) : t('configs.installTitle', { name: incoming }),
        description: info.exists ? t('configs.replaceBody', { name: installed, key: configText(info.key), incoming }) : t('configs.installBody'),
        body: (
            <div className="flex flex-col gap-3">
                {info.picture ? <img src={info.picture} alt="" className="aspect-video w-full rounded-md border-2 border-edge object-cover" /> : null}
                <ConfigDownloads downloads={info.downloads} t={t} />
            </div>
        ),
        confirmLabel: t(info.exists ? 'configs.replace' : 'configs.installConfirm'),
    });
}

/** Make a config for a game folder, or install one from an archive (always asking first). */
export function useConfigActions() {
    const { t } = useI18n();
    const [editor, setEditor] = useState<ConfigEditorTarget | null>(null);
    const [importing, setImporting] = useState(false);
    const pickFolder = useCommandMutation('gameConfigs.pickFolder', { onSuccess: (found) => (found ? setEditor({ kind: 'new', path: found.path, draft: found.draft }) : undefined) });

    /** Every archive is confirmed first, picked or dropped: the prompt is where the user sees what the config does. */
    const install = async (info: GameConfigArchiveInfo) => {
        if (!(await confirmConfigInstall(t, info))) return;
        await invokeCommand('gameConfigs.importArchive', { path: info.path, replace: info.exists });
        toast.success(t('configs.imported', { name: configText(info.name) }));
    };

    const run = async (find: () => Promise<GameConfigArchiveInfo | null>) => {
        setImporting(true);
        try {
            const info = await find();
            if (info) await install(info);
        } catch (error) {
            toast.error(errorMessage(error));
        } finally {
            setImporting(false);
        }
    };

    return {
        makeConfig: () => pickFolder.mutate(),
        making: pickFolder.isPending,
        importConfig: () => void run(() => invokeCommand('gameConfigs.pickArchive', undefined)),
        /** A dropped archive. */
        importPath: (path: string) => void run(() => invokeCommand('gameConfigs.inspectArchive', { path })),
        importing,
        edit: (key: string) => setEditor({ kind: 'edit', key }),
        editor: editor ? <GameConfigEditor target={editor} onClose={() => setEditor(null)} /> : null,
    };
}

/** The installed configs, with the buttons to add more. */
export function GameConfigsList() {
    const { t } = useI18n();
    const catalog = useGameCatalog().data ?? [];
    const games = useGames().data ?? [];
    const actions = useConfigActions();
    const exportConfig = useCommandMutation('gameConfigs.export', { successToast: (saved) => (saved ? t('configs.exported', { path: saved }) : null) });

    return (
        <div className="flex flex-col gap-3">
            <div className="flex flex-wrap gap-2.5">
                <BlockButton size="sm" variant="primary" tooltip={t('tips.configs.make')} title={t('configs.make')} onClick={actions.makeConfig} loading={actions.making} />
                <BlockButton size="sm" tooltip={t('tips.configs.import')} title={t('configs.import')} onClick={actions.importConfig} loading={actions.importing} />
            </div>
            {catalog.length === 0 ? (
                <Inset>
                    <EmptyState size="sm" title={t('configs.none')} description={t('configs.noneHint')} />
                </Inset>
            ) : (
                <ul className="flex flex-col gap-2" aria-label={t('configs.listLabel')}>
                    {catalog.map((def) => {
                        const used = games.filter((g) => g.gameKey === def.key).length;
                        return (
                            <li key={def.key} className="umh-card flex items-center gap-3 p-1.5 pr-3">
                                {def.art.card ? <img src={def.art.card} alt="" className="aspect-video w-24 shrink-0 rounded-md object-cover" /> : <span className="aspect-video w-24 shrink-0 rounded-md bg-inset" />}
                                <div className="min-w-0 flex-1">
                                    <div className="flex min-w-0 items-center gap-2">
                                        <PlainText text={def.name} lines={1} className="min-w-0 font-bold text-heading" />
                                        {def.ownConfig ? <Badge variant="flag" tone="secondary">{t('configs.yours')}</Badge> : null}
                                    </div>
                                    <p className="text-sm text-muted">{used > 0 ? t('configs.usedBy', { count: used }) : t('configs.unused')}</p>
                                </div>
                                {def.ownConfig ? <BlockButton size="xs" tooltip={t('tips.configs.export')} title={t('configs.export')} onClick={() => exportConfig.mutate({ key: def.key })} loading={exportConfig.isPending && exportConfig.variables.key === def.key} /> : null}
                                <BlockButton size="xs" tooltip={t('tips.configs.edit')} title={t('configs.edit')} onClick={() => actions.edit(def.key)} />
                            </li>
                        );
                    })}
                </ul>
            )}
            <p className="text-sm text-muted">{t('configs.dropHint')}</p>
            {actions.editor}
        </div>
    );
}
