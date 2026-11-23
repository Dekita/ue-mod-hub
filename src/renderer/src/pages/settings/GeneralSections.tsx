import { CheckCircle2, Code2, FolderOpen, FolderSync, RefreshCw, Rocket, ScrollText } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Badge, Button, Card, CardBody, CardHeader, ProgressBar, SettingRow, Switch } from '@/components/ui';
import type { Tone } from '@/components/ui';
import { useAppInfo, useCommandMutation, useSettings, useUpdateSettings, useUpdaterState } from '@/data';
import { formatPercent } from '@/lib/format';
import { useI18n } from '@/i18n';
import type { UpdaterPhase } from '@shared/types';

export function AppSection() {
    const { t } = useI18n();
    const settings = useSettings().data;
    const { update } = useUpdateSettings();
    return (
        <div className="flex flex-col gap-4">
            <Card>
                <CardHeader title={t('settings.startup.title')} />
                <CardBody className="divide-y divide-line py-0 pb-1">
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
                </CardBody>
            </Card>
            <Card>
                <CardHeader title={t('settings.integrations.title')} />
                <CardBody className="divide-y divide-line py-0 pb-1">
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
                </CardBody>
            </Card>
        </div>
    );
}

const PHASE_TONE: Record<UpdaterPhase, Tone> = {
    idle: 'neutral',
    disabled: 'neutral',
    checking: 'info',
    available: 'primary',
    downloading: 'primary',
    ready: 'success',
    upToDate: 'success',
    error: 'danger',
};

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

    return (
        <div className="flex flex-col gap-4">
            <Card>
                <CardHeader title={t('settings.updates.title')} />
                <CardBody>
                    <div className="flex flex-wrap items-center gap-4 rounded-lg border border-line bg-surface-0/40 p-3">
                        <div className="min-w-0 flex-1">
                            <div className="text-xs text-fg-muted">{t('settings.updates.current')}</div>
                            <div className="text-lg font-semibold tabular">{info ? t('app.version', { version: info.version }) : '—'}</div>
                            <div className="mt-1 flex items-center gap-2" role="status">
                                <Badge tone={PHASE_TONE[phase]} dot icon={phase === 'upToDate' ? CheckCircle2 : undefined}>
                                    {status}
                                </Badge>
                            </div>
                            {phase === 'downloading' ? <ProgressBar value={state?.progress ?? null} className="mt-2 max-w-xs" label={status} /> : null}
                        </div>
                        <div className="flex gap-2">
                            {phase === 'available' ? (
                                <Button variant="primary" onClick={() => install.mutate()} loading={install.isPending}>
                                    {t('updater.download')}
                                </Button>
                            ) : null}
                            {phase === 'ready' ? (
                                <Button variant="primary" icon={Rocket} onClick={() => install.mutate()} loading={install.isPending}>
                                    {t('updater.install')}
                                </Button>
                            ) : null}
                            <Button icon={RefreshCw} onClick={() => check.mutate()} loading={check.isPending || phase === 'checking'} disabled={phase === 'disabled' || phase === 'downloading'}>
                                {t('updater.check')}
                            </Button>
                        </div>
                    </div>
                    <SettingRow
                        className="mt-1"
                        title={t('settings.updates.auto')}
                        description={t('settings.updates.autoDescription')}
                        control={(p) => <Switch {...p} checked={settings?.updates.auto ?? false} onCheckedChange={(v) => update({ updates: { auto: v } })} disabled={phase === 'disabled'} />}
                    />
                </CardBody>
            </Card>
        </div>
    );
}

export function StorageSection() {
    const { t } = useI18n();
    const settings = useSettings().data;
    const pick = useCommandMutation('settings.pickCacheDir', { successToast: (result) => (result ? t('settings.storage.changed') : null) });
    const reveal = useCommandMutation('app.reveal');
    return (
        <Card>
            <CardHeader title={t('settings.storage.title')} description={t('settings.storage.description')} />
            <CardBody>
                <div className="text-xs font-medium text-fg-muted">{t('settings.storage.path')}</div>
                <div className="mt-1.5 flex items-center gap-2">
                    <code className="selectable min-w-0 flex-1 truncate rounded-md border border-line bg-surface-0/60 px-2.5 py-1.5 font-mono text-xs" title={settings?.cacheDir}>
                        {settings?.cacheDir ?? '—'}
                    </code>
                    <Button icon={FolderOpen} onClick={() => reveal.mutate({ target: { kind: 'cache' } })}>
                        {t('settings.storage.reveal')}
                    </Button>
                    <Button icon={FolderSync} onClick={() => pick.mutate()} loading={pick.isPending}>
                        {t('settings.storage.change')}
                    </Button>
                </div>
            </CardBody>
        </Card>
    );
}

export function AdvancedSection() {
    const { t } = useI18n();
    const navigate = useNavigate();
    const settings = useSettings().data;
    const { update } = useUpdateSettings();
    const devtools = useCommandMutation('app.toggleDevtools');
    return (
        <Card>
            <CardHeader title={t('settings.advanced.title')} />
            <CardBody className="divide-y divide-line py-0 pb-1">
                <SettingRow
                    title={t('settings.advanced.devtools')}
                    description={t('settings.advanced.devtoolsDescription')}
                    control={(p) => <Switch {...p} checked={settings?.devtools ?? false} onCheckedChange={(v) => update({ devtools: v })} />}
                />
                <SettingRow
                    title={t('settings.advanced.openDevtools')}
                    control={(p) => (
                        <Button {...p} size="sm" icon={Code2} onClick={() => devtools.mutate()}>
                            {t('settings.advanced.openDevtools')}
                        </Button>
                    )}
                />
                <SettingRow
                    title={t('settings.advanced.setup')}
                    description={t('settings.advanced.setupDescription')}
                    control={(p) => (
                        <Button {...p} size="sm" icon={Rocket} onClick={() => navigate('/welcome')}>
                            {t('settings.advanced.runSetup')}
                        </Button>
                    )}
                />
                <SettingRow
                    title={t('settings.advanced.logs')}
                    description={t('settings.advanced.logsDescription')}
                    control={(p) => (
                        <Button {...p} size="sm" icon={ScrollText} onClick={() => navigate('/logs')}>
                            {t('settings.advanced.openLogs')}
                        </Button>
                    )}
                />
            </CardBody>
        </Card>
    );
}
