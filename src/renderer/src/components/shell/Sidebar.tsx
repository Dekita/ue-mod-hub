import { Activity, CircleHelp, Gamepad2, Package, ScrollText, Server, Settings, UserRound } from 'lucide-react';
import { NavLink } from 'react-router-dom';
import type { ComponentType, ReactNode } from 'react';
import { ProgressBar, Spinner } from '@/components/ui';
import { hasServerBrowser } from '@/components/game/labels';
import { useActiveGame, useJobs, useNexusState, useUiStore } from '@/data';
import { cn } from '@/lib/cn';
import { useT } from '@/i18n';
import { GameSwitcher } from './GameSwitcher';

function NavItem({ to, icon: Icon, children, badge }: { to: string; icon: ComponentType<{ className?: string }>; children: ReactNode; badge?: ReactNode }) {
    return (
        <NavLink
            to={to}
            className={({ isActive }) =>
                cn(
                    'group relative flex h-9 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors',
                    'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus',
                    isActive ? 'bg-surface-3 text-fg' : 'text-fg-muted hover:bg-surface-2 hover:text-fg',
                )
            }
        >
            {({ isActive }) => (
                <>
                    <span className={cn('absolute top-2 bottom-2 left-0 w-[3px] rounded-r-full bg-primary-ink transition-opacity', isActive ? 'opacity-100' : 'opacity-0')} aria-hidden />
                    <Icon className={cn('size-[18px] shrink-0', isActive ? 'text-primary-ink' : 'text-fg-subtle group-hover:text-fg-muted')} />
                    <span className="flex-1 truncate">{children}</span>
                    {badge}
                </>
            )}
        </NavLink>
    );
}

function ActivitySummary() {
    const t = useT();
    const jobs = useJobs().data ?? [];
    const open = useUiStore((s) => s.activityOpen);
    const toggle = useUiStore((s) => s.toggleActivity);
    const active = jobs.filter((j) => j.state === 'running' || j.state === 'queued');
    const failed = jobs.filter((j) => j.state === 'failed').length;
    const determinate = active.filter((j) => j.progress !== null);
    const progress = determinate.length && determinate.length === active.length ? determinate.reduce((sum, j) => sum + (j.progress ?? 0), 0) / determinate.length : null;
    const label = active.length ? t('activity.running', { count: active.length }) : jobs.length ? t('activity.idle') : t('activity.empty');
    return (
        <button
            type="button"
            onClick={toggle}
            aria-expanded={open}
            aria-controls="activity-panel"
            className={cn(
                'w-full rounded-lg border px-3 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
                open ? 'border-primary/50 bg-surface-3' : 'border-line bg-surface-1/70 hover:bg-surface-2',
            )}
        >
            <span className="flex items-center gap-2">
                {active.length ? <Spinner size="xs" className="text-primary-ink" /> : <Activity className="size-3.5 text-fg-subtle" aria-hidden />}
                <span className="text-xs font-semibold text-fg">{t('activity.title')}</span>
                {failed ? <span className="ml-auto rounded-full bg-danger px-1.5 text-2xs font-semibold text-on-danger tabular">{failed}</span> : null}
            </span>
            <span className="mt-0.5 block truncate text-2xs text-fg-muted">{label}</span>
            {active.length ? <ProgressBar value={progress} size="xs" className="mt-1.5" label={label} /> : null}
        </button>
    );
}

function NexusChip() {
    const t = useT();
    const nexus = useNexusState().data;
    if (!nexus) return null;
    const limits = nexus.rateLimits;
    return (
        <NavLink
            to="/settings/nexus"
            className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-2xs text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg focus-visible:outline-2 focus-visible:outline-focus"
        >
            <span className={cn('flex size-6 items-center justify-center rounded-full', nexus.account ? 'bg-primary/20 text-primary-ink' : 'bg-surface-3')}>
                <UserRound className="size-3.5" aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-fg">{nexus.account?.name ?? t('settings.nexus.notConnected')}</span>
                <span className="block truncate">
                    {nexus.account
                        ? limits?.hourlyRemaining !== null && limits?.hourlyRemaining !== undefined
                            ? `${t('settings.nexus.rateLimits')}: ${limits.hourlyRemaining} / ${limits.dailyRemaining ?? '—'}`
                            : t('settings.nexus.connected')
                        : t('app.nexus')}
                </span>
            </span>
        </NavLink>
    );
}

export function Sidebar() {
    const t = useT();
    const { game } = useActiveGame();
    return (
        <aside className="relative z-10 flex w-[var(--sidebar-w)] shrink-0 flex-col gap-3 border-r border-line/70 bg-surface-1/85 p-3 backdrop-blur-md">
            <GameSwitcher />
            <nav aria-label={t('nav.label')} className="flex flex-col gap-0.5">
                <NavItem to="/play" icon={Gamepad2}>
                    {t('nav.play')}
                </NavItem>
                <NavItem to="/mods" icon={Package}>
                    {t('nav.mods')}
                </NavItem>
                {hasServerBrowser(game) ? (
                    <NavItem to="/servers" icon={Server}>
                        {t('nav.servers')}
                    </NavItem>
                ) : null}
                <div className="my-2 h-px bg-line/70" role="separator" />
                <NavItem to="/logs" icon={ScrollText}>
                    {t('nav.logs')}
                </NavItem>
                <NavItem to="/settings" icon={Settings}>
                    {t('nav.settings')}
                </NavItem>
                <NavItem to="/about" icon={CircleHelp}>
                    {t('nav.help')}
                </NavItem>
            </nav>
            <div className="mt-auto flex flex-col gap-2">
                <ActivitySummary />
                <NexusChip />
            </div>
        </aside>
    );
}
