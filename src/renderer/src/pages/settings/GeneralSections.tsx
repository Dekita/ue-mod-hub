/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/settings/GeneralSections.tsx
* 
* Provides the shared settings panel layout and the general app settings sections built on it.
* 
*/
import { useState } from 'react';
import type { ReactNode } from 'react';
import { PROXY_MODES, normaliseProxyUrl } from '@shared/proxy';
import type { ProxyMode } from '@shared/proxy';
import { useNavigate } from 'react-router-dom';
import { BlockButton, Facts, Input, Inset, Panel, ProgressBar, Select, SettingRow, Switch, toast } from '@/components/ui';
import { useAppInfo, useCommandMutation, useSettings, useUpdateSettings, useUpdaterState } from '@/data';
import { cn } from '@/lib/cn';
import { AVAILABLE_LOCALES, DEV_LOCALE, resolveLocale, useI18n } from '@/i18n';
import { updaterStatusText } from '@/components/shell/updater-text';
import { GameConfigsList } from '@/components/game/configs/GameConfigsPanel';

/** A settings panel: heavy title, optional muted line, then its rows. */
export function SettingsPanel({
    id,
    title,
    description,
    actions,
    children,
    className,
}: {
    id: string;
    title: ReactNode;
    description?: ReactNode;
    actions?: ReactNode;
    children: ReactNode;
    className?: string;
}) {
    return (
        <Panel asChild padding="md" className={cn('flex flex-col gap-3', className)}>
            <section aria-labelledby={id}>
                <div className="flex flex-wrap items-center gap-3">
                    <div className="min-w-0 flex-1">
                        <h2 id={id} className="umh-h2">
                            {title}
                        </h2>
                        {description ? <p className="mt-0.5 text-sm text-muted">{description}</p> : null}
                    </div>
                    {actions}
                </div>
                {children}
            </section>
        </Panel>
    );
}

/** Launch at login, start minimized, minimize to tray. */
export function StartupSection() {
    const { t } = useI18n();
    const settings = useSettings().data;
    const { update } = useUpdateSettings();
    return (
        <SettingsPanel id="startup-title" title={t('settings.startup.title')}>
            <div className="flex flex-col">
                <SettingRow
                    title={t('settings.startup.launchAtLogin')}
                    description={t('settings.startup.launchAtLoginDescription')}
                    control={(p) => <Switch {...p} checked={settings?.startup.launchAtLogin ?? false} onCheckedChange={(v) => update({ startup: { launchAtLogin: v } })} />}
                />
                <SettingRow
                    title={t('settings.startup.startMinimized')}
                    description={t('settings.startup.startMinimizedDescription')}
                    control={(p) => <Switch {...p} checked={settings?.startup.startMinimized ?? false} onCheckedChange={(v) => update({ startup: { startMinimized: v } })} />}
                />
                <SettingRow
                    title={t('settings.startup.minimizeToTray')}
                    description={t('settings.startup.minimizeToTrayDescription')}
                    control={(p) => <Switch {...p} checked={settings?.startup.minimizeToTray ?? false} onCheckedChange={(v) => update({ startup: { minimizeToTray: v } })} />}
                />
            </div>
        </SettingsPanel>
    );
}

/** Mod Manager Download links, Discord status, the active-user count. */
export function IntegrationsSection() {
    const { t } = useI18n();
    const settings = useSettings().data;
    const { update } = useUpdateSettings();
    return (
        <SettingsPanel id="integrations-title" title={t('settings.integrations.title')}>
            <div className="flex flex-col">
                <SettingRow
                    title={t('settings.integrations.nxm')}
                    description={t('settings.integrations.nxmDescription')}
                    control={(p) => <Switch {...p} checked={settings?.integrations.nxmLinks ?? false} onCheckedChange={(v) => update({ integrations: { nxmLinks: v } })} />}
                />
                <SettingRow
                    title={t('settings.integrations.discord')}
                    description={t('settings.integrations.discordDescription')}
                    control={(p) => <Switch {...p} checked={settings?.integrations.discordRpc ?? false} onCheckedChange={(v) => update({ integrations: { discordRpc: v } })} />}
                />
                <SettingRow
                    title={t('settings.integrations.userCount')}
                    description={t('settings.integrations.userCountDescription')}
                    control={(p) => <Switch {...p} checked={settings?.integrations.userCount ?? false} onCheckedChange={(v) => update({ integrations: { userCount: v } })} />}
                />
            </div>
        </SettingsPanel>
    );
}

export function UpdatesSection() {
    const { t, locale } = useI18n();
    const info = useAppInfo().data;
    const state = useUpdaterState().data;
    const settings = useSettings().data;
    const { update } = useUpdateSettings();
    const check = useCommandMutation('updater.check');
    const install = useCommandMutation('updater.install');

    const phase = state?.phase ?? 'idle';
    const status = updaterStatusText(state ?? { phase, availableVersion: null, progress: null, error: null }, t, locale);
    const emphasise = phase === 'available' || phase === 'ready' || phase === 'downloading';

    return (
        <SettingsPanel id="updates-title" title={t('settings.updates.title')}>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
                <div className="min-w-0 flex-1 basis-[240px]">
                    <div className="text-[1rem] font-extrabold text-heading tabular">{info ? t('app.version', { version: info.version }) : t('common.noValue')}</div>
                    <div role="status" className={phase === 'error' ? 'text-[0.875rem] font-semibold text-danger-ink' : undefined}>
                        {phase === 'error' ? status : <Facts parts={[t('settings.updates.current'), emphasise ? { em: status } : status]} />}
                    </div>
                    {phase === 'downloading' ? <ProgressBar value={state?.progress ?? null} className="mt-2 max-w-xs" label={status} /> : null}
                </div>
                <div className="flex shrink-0 flex-wrap gap-3">
                    {phase === 'available' ? (
                        <BlockButton
                            size="sm"
                            variant="primary"
                            tooltip={t('tips.update.download', {
                                version: state?.availableVersion ?? '',
                            })}
                            title={t('updater.download')}
                            onClick={() => install.mutate()}
                            loading={install.isPending}
                        />
                    ) : null}
                    {phase === 'ready' ? (
                        <BlockButton
                            size="sm"
                            variant="primary"
                            tooltip={t('tips.update.install', {
                                version: state?.availableVersion ?? '',
                            })}
                            title={t('updater.install')}
                            onClick={() => install.mutate()}
                            loading={install.isPending}
                        />
                    ) : null}
                    <BlockButton
                        size="sm"
                        tooltip={t('tips.settings.checkUpdate')}
                        title={t('updater.check')}
                        onClick={() => check.mutate()}
                        loading={check.isPending || phase === 'checking'}
                        disabled={phase === 'disabled' || phase === 'downloading'}
                    />
                </div>
            </div>
            {/* Always toggleable: the choice is saved even where the updater cannot run (dev builds). */}
            <SettingRow
                className="border-t-3 border-edge pt-3 pb-0"
                title={t('settings.updates.auto')}
                description={phase === 'disabled' ? `${t('settings.updates.autoDescription')} ${t('settings.quick.updatesDevNote')}` : t('settings.updates.autoDescription')}
                control={(p) => <Switch {...p} checked={settings?.updates.auto ?? false} onCheckedChange={(v) => update({ updates: { auto: v } })} />}
            />
            <SettingRow
                title={t('settings.updates.checkGames')}
                description={t('settings.updates.checkGamesDescription')}
                control={(p) => <Switch {...p} checked={settings?.updates.checkGames ?? false} onCheckedChange={(v) => update({ updates: { checkGames: v } })} />}
            />
        </SettingsPanel>
    );
}

/** The installed game configs (make, import, edit, export), and their folder. */
export function GameConfigsSection() {
    const { t } = useI18n();
    const reveal = useCommandMutation('app.reveal');
    const reload = useCommandMutation('games.reloadCatalog', {
        successToast: (catalog) => t('settings.configs.reloaded', { count: catalog.length }),
    });
    return (
        <SettingsPanel
            id="game-configs-title"
            title={t('settings.configs.title')}
            description={t('settings.configs.description')}
            actions={
                <>
                    <BlockButton size="xs" tooltip={t('tips.settings.configsOpen')} title={t('settings.configs.open')} onClick={() => reveal.mutate({ target: { kind: 'gameConfigs' } })} />
                    <BlockButton size="xs" tooltip={t('tips.settings.configsReload')} title={t('settings.configs.reload')} onClick={() => reload.mutate()} loading={reload.isPending} />
                </>
            }
        >
            <GameConfigsList />
        </SettingsPanel>
    );
}

export function StorageSection() {
    const { t } = useI18n();
    const settings = useSettings().data;
    const pick = useCommandMutation('settings.pickCacheDir', {
        successToast: (result) => (result ? t('settings.storage.changed') : null),
    });
    const reveal = useCommandMutation('app.reveal');
    return (
        <SettingsPanel id="storage-title" title={t('settings.storage.title')} description={t('settings.storage.description')}>
            <div className="flex flex-col gap-1.5">
                <span className="text-base font-bold text-heading">{t('settings.storage.path')}</span>
                <div className="flex flex-wrap items-center gap-3">
                    <Inset className="selectable min-w-0 flex-1 basis-[280px] truncate px-3.5 py-2.5 font-mono text-[0.8125rem]" title={settings?.cacheDir}>
                        {settings?.cacheDir ?? t('common.noValue')}
                    </Inset>
                    <BlockButton size="sm" tooltip={t('tips.settings.storageReveal')} title={t('settings.storage.reveal')} onClick={() => reveal.mutate({ target: { kind: 'cache' } })} />
                    <BlockButton size="sm" tooltip={t('tips.settings.storageChange')} title={t('settings.storage.change')} onClick={() => pick.mutate()} loading={pick.isPending} />
                </div>
            </div>
        </SettingsPanel>
    );
}

/** System proxy, none, or a typed-in address (saved only once it is valid). */
function ProxyRows() {
    const { t } = useI18n();
    const settings = useSettings().data;
    const { update } = useUpdateSettings();
    const network = settings?.network ?? { proxy: 'system' as const, proxyUrl: '' };
    const [mode, setMode] = useState<ProxyMode | null>(null);
    const [draft, setDraft] = useState<string | null>(null);
    const shown = mode ?? network.proxy;
    const address = draft ?? network.proxyUrl;
    const valid = normaliseProxyUrl(address) !== null;
    const unsaved = shown === 'custom' && (network.proxy !== 'custom' || address.trim() !== network.proxyUrl);
    const save = () => {
        const url = normaliseProxyUrl(address);
        if (!url) return;
        update({ network: { proxy: 'custom', proxyUrl: url } });
        setMode(null);
        setDraft(null);
        toast.success(t('settings.advanced.proxySaved'));
    };
    return (
        <>
            <SettingRow
                title={t('settings.advanced.proxy')}
                description={t('settings.advanced.proxyDescription')}
                control={(p) => (
                    <Select
                        id={p.id}
                        className="w-44"
                        value={shown}
                        onValueChange={(v) => {
                            const next = v as ProxyMode;
                            // A custom proxy waits for a valid address; the others apply at once.
                            if (next === 'custom' && !normaliseProxyUrl(network.proxyUrl)) return setMode('custom');
                            setMode(null);
                            update({ network: { proxy: next } });
                        }}
                        options={PROXY_MODES.map((value) => ({ value, label: t(`settings.advanced.proxyModes.${value}`) }))}
                    />
                )}
            />
            {shown === 'custom' ? (
                <SettingRow
                    title={t('settings.advanced.proxyUrl')}
                    description={address.trim() && !valid ? t('settings.advanced.proxyUrlInvalid') : t('settings.advanced.proxyUrlHint')}
                    control={(p) => (
                        <div className="flex items-center gap-2">
                            <Input
                                id={p.id}
                                size="sm"
                                className="w-64"
                                spellCheck={false}
                                placeholder="http://127.0.0.1:7890"
                                value={address}
                                invalid={Boolean(address.trim()) && !valid}
                                onChange={(e) => setDraft(e.target.value)}
                                onKeyDown={(e) => (e.key === 'Enter' ? save() : undefined)}
                            />
                            <BlockButton size="xs" variant={unsaved ? 'primary' : 'default'} tooltip={t('tips.settings.proxySave')} title={t('settings.advanced.proxySave')} disabled={!valid || !unsaved} onClick={save} />
                        </div>
                    )}
                />
            ) : null}
        </>
    );
}

export function AdvancedSection() {
    const { t } = useI18n();
    const navigate = useNavigate();
    const settings = useSettings().data;
    const { update } = useUpdateSettings();
    const devtools = useCommandMutation('app.toggleDevtools');
    const language = resolveLocale(settings?.locale);
    // Dev builds list the key-showing `dev` language first (English stays the default).
    const languages = [...(import.meta.env.DEV ? [{ value: DEV_LOCALE, label: t('settings.appearance.devLocale') }] : []), ...AVAILABLE_LOCALES.map((l) => ({ value: l.id, label: l.label }))];
    return (
        <SettingsPanel id="advanced-title" title={t('settings.advanced.title')}>
            <div className="flex flex-col">
                <SettingRow
                    title={t('settings.appearance.language')}
                    description={t('settings.appearance.languageDescription')}
                    control={(p) => <Select id={p.id} className="w-44" value={language} onValueChange={(v) => update({ locale: v })} options={languages} />}
                />
                <ProxyRows />
                <SettingRow
                    title={t('settings.advanced.skipManaged')}
                    description={t('settings.advanced.skipManagedDescription')}
                    control={(p) => <Switch {...p} checked={settings?.installs.skipManaged ?? true} onCheckedChange={(v) => update({ installs: { skipManaged: v } })} />}
                />
                <SettingRow
                    title={t('settings.advanced.devtools')}
                    description={t('settings.advanced.devtoolsDescription')}
                    control={(p) => <Switch {...p} checked={settings?.devtools ?? false} onCheckedChange={(v) => update({ devtools: v })} />}
                />
                <SettingRow
                    title={t('settings.advanced.openDevtools')}
                    control={(p) => <BlockButton {...p} size="xs" tooltip={t('tips.settings.devtools')} title={t('settings.advanced.openDevtoolsShort')} onClick={() => devtools.mutate()} />}
                />
                <SettingRow
                    title={t('settings.advanced.setup')}
                    description={t('settings.advanced.setupDescription')}
                    control={(p) => <BlockButton {...p} size="xs" tooltip={t('tips.settings.runSetup')} title={t('settings.advanced.runSetup')} onClick={() => void navigate('/welcome')} />}
                />
                <SettingRow
                    title={t('settings.advanced.logs')}
                    description={t('settings.advanced.logsDescription')}
                    control={(p) => <BlockButton {...p} size="xs" tooltip={t('tips.settings.openLogs')} title={t('settings.advanced.openLogs')} onClick={() => void navigate('/logs')} />}
                />
            </div>
        </SettingsPanel>
    );
}
