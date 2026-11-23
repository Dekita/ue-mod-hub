import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { BlockButton, Facts, Inset, Panel, ProgressBar, SettingRow, Switch } from '@/components/ui';
import { useAppInfo, useCommandMutation, useSettings, useUpdateSettings, useUpdaterState } from '@/data';
import { cn } from '@/lib/cn';
import { formatPercent } from '@/lib/format';
import { useI18n } from '@/i18n';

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
        <Panel asChild className={cn('flex flex-col gap-3 px-5 py-[18px]', className)}>
            <section aria-labelledby={id}>
                <div className="flex flex-wrap items-center gap-3.5">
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

/** The four switches people actually flip, on the first tab (also under App Options with explanations). */
export function QuickOptions() {
    const { t } = useI18n();
    const settings = useSettings().data;
    const { update } = useUpdateSettings();
    const phase = useUpdaterState().data?.phase;
    return (
        <SettingsPanel id="quick-options-title" title={t('settings.quick.title')}>
            <div className="flex flex-col">
                <SettingRow
                    className="py-1.5"
                    title={t('settings.quick.nxm')}
                    control={(p) => <Switch {...p} checked={settings?.integrations.nxmLinks ?? false} onCheckedChange={(v) => update({ integrations: { nxmLinks: v } })} />}
                />
                <SettingRow
                    className="py-1.5"
                    title={t('settings.quick.discord')}
                    control={(p) => <Switch {...p} checked={settings?.integrations.discordRpc ?? false} onCheckedChange={(v) => update({ integrations: { discordRpc: v } })} />}
                />
                <SettingRow
                    className="py-1.5"
                    title={t('settings.quick.tray')}
                    control={(p) => <Switch {...p} checked={settings?.startup.minimizeToTray ?? false} onCheckedChange={(v) => update({ startup: { minimizeToTray: v } })} />}
                />
                <SettingRow
                    className="py-1.5"
                    title={t('settings.quick.updates')}
                    description={phase === 'disabled' ? t('settings.quick.updatesDevNote') : undefined}
                    control={(p) => <Switch {...p} checked={settings?.updates.auto ?? false} onCheckedChange={(v) => update({ updates: { auto: v } })} />}
                />
            </div>
        </SettingsPanel>
    );
}

export function AppSection() {
    const { t } = useI18n();
    const settings = useSettings().data;
    const { update } = useUpdateSettings();
    return (
        <>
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
                </div>
            </SettingsPanel>
        </>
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
    const version = state?.availableVersion ?? '';
    const status =
        phase === 'available'
            ? t('updater.available', { version })
            : phase === 'downloading'
              ? t('updater.downloading', { percent: formatPercent(state?.progress ?? 0, locale) })
              : phase === 'ready'
                ? t('updater.ready', { version })
                : phase === 'error'
                  ? t('updater.error', { error: state?.error ?? t('common.unknown') })
                  : t(`updater.${phase}`);
    const emphasise = phase === 'available' || phase === 'ready' || phase === 'downloading';

    return (
        <SettingsPanel id="updates-title" title={t('settings.updates.title')}>
            <div>
                <div className="text-[1rem] font-extrabold text-heading tabular">{info ? t('app.version', { version: info.version }) : '—'}</div>
                <div role="status" className={phase === 'error' ? 'text-[0.875rem] font-semibold text-danger-ink' : undefined}>
                    {phase === 'error' ? status : <Facts parts={[t('settings.updates.current'), emphasise ? { em: status } : status]} />}
                </div>
                {phase === 'downloading' ? <ProgressBar value={state?.progress ?? null} className="mt-2 max-w-xs" label={status} /> : null}
            </div>
            <div className="flex flex-wrap gap-3">
                {phase === 'available' ? <BlockButton size="sm" variant="primary" title={t('updater.download')} onClick={() => install.mutate()} loading={install.isPending} /> : null}
                {phase === 'ready' ? <BlockButton size="sm" variant="primary" title={t('updater.install')} onClick={() => install.mutate()} loading={install.isPending} /> : null}
                <BlockButton
                    size="sm"
                    title={t('updater.check')}
                    onClick={() => check.mutate()}
                    loading={check.isPending || phase === 'checking'}
                    disabled={phase === 'disabled' || phase === 'downloading'}
                />
            </div>
            {/* Always toggleable: the choice is saved even where the updater cannot run (dev builds). */}
            <SettingRow
                title={t('settings.updates.auto')}
                description={phase === 'disabled' ? `${t('settings.updates.autoDescription')} ${t('settings.quick.updatesDevNote')}` : t('settings.updates.autoDescription')}
                control={(p) => <Switch {...p} checked={settings?.updates.auto ?? false} onCheckedChange={(v) => update({ updates: { auto: v } })} />}
            />
        </SettingsPanel>
    );
}

/** "Game Configs": where to add/tweak game JSON files, and a reload without restarting. */
export function GameConfigsSection() {
    const { t } = useI18n();
    const reveal = useCommandMutation('app.reveal');
    const reload = useCommandMutation('games.reloadCatalog', { successToast: (catalog) => t('settings.configs.reloaded', { count: catalog.length }) });
    return (
        <SettingsPanel id="game-configs-title" title={t('settings.configs.title')} description={t('settings.configs.description')}>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,240px),1fr))] gap-3">
                <BlockButton size="sm" title={t('settings.configs.open')} subtitle={t('settings.configs.openSub')} onClick={() => reveal.mutate({ target: { kind: 'gameConfigs' } })} />
                <BlockButton size="sm" title={t('settings.configs.reload')} subtitle={t('settings.configs.reloadSub')} onClick={() => reload.mutate()} loading={reload.isPending} />
            </div>
        </SettingsPanel>
    );
}

export function StorageSection() {
    const { t } = useI18n();
    const settings = useSettings().data;
    const pick = useCommandMutation('settings.pickCacheDir', { successToast: (result) => (result ? t('settings.storage.changed') : null) });
    const reveal = useCommandMutation('app.reveal');
    return (
        <SettingsPanel id="storage-title" title={t('settings.storage.title')} description={t('settings.storage.description')}>
            <div className="flex flex-col gap-1.5">
                <span className="text-base font-bold text-heading">{t('settings.storage.path')}</span>
                <div className="flex flex-wrap items-center gap-3">
                    <Inset className="selectable min-w-0 flex-1 basis-[280px] truncate px-3.5 py-2.5 font-mono text-[0.8125rem]" title={settings?.cacheDir}>
                        {settings?.cacheDir ?? '—'}
                    </Inset>
                    <BlockButton size="sm" title={t('settings.storage.reveal')} onClick={() => reveal.mutate({ target: { kind: 'cache' } })} />
                    <BlockButton size="sm" title={t('settings.storage.change')} onClick={() => pick.mutate()} loading={pick.isPending} />
                </div>
            </div>
        </SettingsPanel>
    );
}

export function AdvancedSection() {
    const { t } = useI18n();
    const navigate = useNavigate();
    const settings = useSettings().data;
    const { update } = useUpdateSettings();
    const devtools = useCommandMutation('app.toggleDevtools');
    return (
        <SettingsPanel id="advanced-title" title={t('settings.advanced.title')}>
            <div className="flex flex-col">
                <SettingRow
                    title={t('settings.advanced.devtools')}
                    description={t('settings.advanced.devtoolsDescription')}
                    control={(p) => <Switch {...p} checked={settings?.devtools ?? false} onCheckedChange={(v) => update({ devtools: v })} />}
                />
                <SettingRow
                    title={t('settings.advanced.openDevtools')}
                    control={(p) => <BlockButton {...p} size="xs" title={t('settings.advanced.openDevtoolsShort')} onClick={() => devtools.mutate()} />}
                />
                <SettingRow
                    title={t('settings.advanced.setup')}
                    description={t('settings.advanced.setupDescription')}
                    control={(p) => <BlockButton {...p} size="xs" title={t('settings.advanced.runSetup')} onClick={() => navigate('/welcome')} />}
                />
                <SettingRow
                    title={t('settings.advanced.logs')}
                    description={t('settings.advanced.logsDescription')}
                    control={(p) => <BlockButton {...p} size="xs" title={t('settings.advanced.openLogs')} onClick={() => navigate('/logs')} />}
                />
            </div>
        </SettingsPanel>
    );
}
