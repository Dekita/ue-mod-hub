import { useState } from 'react';
import { AlertTriangle, ArrowRight, CheckCircle2, KeyRound, Package, Search } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { InstalledMod, ManagedGame, ModUpdate } from '@shared/types';
import { Button, Card, CardBody, CardHeader, EmptyState, ErrorState, Skeleton, Spinner, Switch, Tooltip } from '@/components/ui';
import { PlainText } from '@/components/safe';
import { queryKeys, useCommandMutation, useCommandQuery } from '@/data';
import { useQueryClient } from '@tanstack/react-query';
import type { UseQueryResult } from '@tanstack/react-query';
import { cn } from '@/lib/cn';
import { safeImageUrl } from '@/lib/safe-url';
import { useT } from '@/i18n';

/** How many mods the Play strip shows before "and N more". */
export const MODS_SHOWN = 8;

/** Alphabetical, so rows never jump around while the user toggles them. */
export function sortForStrip(mods: readonly InstalledMod[]): InstalledMod[] {
    return [...mods].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

export interface ModsSummaryProps {
    game: ManagedGame;
    /** Result of mods.checkUpdates, or null when it is not checked (no Nexus key / no Nexus mods). */
    updates: UseQueryResult<ModUpdate[]> | null;
    hasNexusKey: boolean;
}

/** Compact list of installed mods with quick enable/disable and the update summary. */
export function ModsSummary({ game, updates, hasNexusKey }: ModsSummaryProps) {
    const t = useT();
    const mods = useCommandQuery('mods.list', { gameId: game.id });
    const list = sortForStrip(mods.data ?? []);
    const shown = list.slice(0, MODS_SHOWN);
    const more = list.length - shown.length;
    const enabled = list.filter((m) => m.enabled).length;

    return (
        <Card role="region" aria-labelledby="mods-summary-title">
            <CardHeader
                icon={<Package className="size-4" aria-hidden />}
                title={<span id="mods-summary-title">{t('play.mods.title')}</span>}
                description={list.length ? t('play.mods.summary', { count: list.length, enabled }) : undefined}
                actions={
                    <Button asChild size="sm" variant="ghost">
                        <Link to="/mods">
                            {t('play.mods.manage')}
                            <ArrowRight className="size-3.5" aria-hidden />
                        </Link>
                    </Button>
                }
            />
            <CardBody className="flex flex-col gap-3">
                {list.length > 0 ? <UpdatesLine updates={updates} hasNexusKey={hasNexusKey} game={game} /> : null}
                {mods.isLoading ? (
                    <div className="grid gap-2 sm:grid-cols-2" aria-label={t('common.loading')}>
                        {Array.from({ length: 4 }, (_, i) => (
                            <Skeleton key={i} className="h-12 rounded-lg" />
                        ))}
                    </div>
                ) : mods.isError ? (
                    <ErrorState size="sm" error={mods.error} onRetry={() => void mods.refetch()} />
                ) : list.length === 0 ? (
                    <EmptyState
                        size="sm"
                        icon={Package}
                        title={t('play.mods.empty')}
                        description={t('play.mods.emptyHint', { game: game.name })}
                        action={
                            <Button asChild size="sm" variant="primary">
                                <Link to="/mods">
                                    <Search className="size-3.5" aria-hidden />
                                    {t('play.mods.browse')}
                                </Link>
                            </Button>
                        }
                    />
                ) : (
                    <>
                        <ul className="grid gap-2 sm:grid-cols-2">
                            {shown.map((mod) => (
                                <ModRow key={mod.key} mod={mod} game={game} />
                            ))}
                        </ul>
                        {more > 0 ? (
                            <Link to="/mods" className="self-start text-xs font-medium umh-link">
                                {t('play.mods.more', { count: more })}
                            </Link>
                        ) : null}
                    </>
                )}
            </CardBody>
        </Card>
    );
}

function UpdatesLine({ updates, hasNexusKey, game }: { updates: ModsSummaryProps['updates']; hasNexusKey: boolean; game: ManagedGame }) {
    const t = useT();
    if (!game.nexusSlug) return null;
    if (!hasNexusKey) {
        return (
            <p className="flex items-center gap-2 text-xs text-fg-muted">
                <KeyRound className="size-3.5 shrink-0 text-fg-subtle" aria-hidden />
                <span>
                    {t('play.mods.noKey')}{' '}
                    <Link to="/settings/nexus" className="umh-link">
                        {t('play.mods.connect')}
                    </Link>
                </span>
            </p>
        );
    }
    if (!updates) return null;
    if (updates.isLoading) {
        return (
            <p className="flex items-center gap-2 text-xs text-fg-muted" aria-live="polite">
                <Spinner size="xs" />
                {t('play.mods.checking')}
            </p>
        );
    }
    if (updates.isError) {
        return (
            <p className="flex items-center gap-2 text-xs text-fg-muted">
                <AlertTriangle className="size-3.5 shrink-0 text-warning-ink" aria-hidden />
                {t('play.mods.checkFailed')}
                <Button size="sm" variant="link" onClick={() => void updates.refetch()} className="text-xs">
                    {t('common.retry')}
                </Button>
            </p>
        );
    }
    const count = updates.data?.length ?? 0;
    if (count === 0) {
        return (
            <p className="flex items-center gap-2 text-xs text-fg-muted">
                <CheckCircle2 className="size-3.5 shrink-0 text-success-ink" aria-hidden />
                {t('play.mods.allUpToDate')}
            </p>
        );
    }
    return (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-info/30 bg-info/10 px-3 py-2">
            <p className="min-w-0 flex-1 text-sm text-info-ink">
                {t('play.mods.updates', { count })}
                <span className="ml-1 text-xs text-fg-muted">
                    {updates.data
                        ?.slice(0, 3)
                        .map((u) => u.name)
                        .join(', ')}
                    {count > 3 ? '…' : ''}
                </span>
            </p>
            <Button asChild size="sm">
                <Link to="/mods">{t('play.mods.review')}</Link>
            </Button>
        </div>
    );
}

function ModRow({ mod, game }: { mod: InstalledMod; game: ManagedGame }) {
    const t = useT();
    const queryClient = useQueryClient();
    const toggle = useCommandMutation('mods.setEnabled', {
        // Write the new state straight into the cache; mods.changed then refetches the real list.
        onSuccess: (_result, { gameId, modKey, enabled }) =>
            queryClient.setQueryData<InstalledMod[]>(queryKeys.command('mods.list', { gameId }), (list) =>
                list?.map((m) => (m.key === modKey ? { ...m, enabled } : m)),
            ),
    });
    const [pictureFailed, setPictureFailed] = useState(false);
    const picture = mod.pictureUrl && !pictureFailed ? safeImageUrl(mod.pictureUrl) : null;
    const cannotEnable = !mod.enabled && !mod.archiveAvailable;
    const switchId = `mod-toggle-${mod.key}`;
    // Show the requested state while the command runs, so the switch responds instantly.
    const checked = toggle.isPending && toggle.variables ? toggle.variables.enabled : mod.enabled;

    return (
        <li className={cn('flex items-center gap-3 rounded-lg border border-line bg-surface-0/40 p-2 pr-3', !checked && 'opacity-70')}>
            <div className="flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-md bg-surface-3 text-fg-subtle">
                {picture ? (
                    <img src={picture} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" draggable={false} onError={() => setPictureFailed(true)} className="size-full object-cover" />
                ) : (
                    <Package className="size-4" aria-hidden />
                )}
            </div>
            <label htmlFor={switchId} className="min-w-0 flex-1 cursor-pointer">
                <PlainText text={mod.name} lines={1} className="text-sm font-medium text-fg" as="span" />
                <span className="block truncate text-2xs text-fg-muted">
                    {mod.version ? `v${mod.version}` : null}
                    {mod.source === 'local' ? ` · ${t('play.mods.local')}` : null}
                </span>
            </label>
            {cannotEnable ? (
                <Tooltip content={t('play.mods.archiveMissing')}>
                    <span tabIndex={0} className="rounded focus-visible:outline-2 focus-visible:outline-focus">
                        <AlertTriangle className="size-4 text-warning-ink" aria-label={t('play.mods.archiveMissing')} />
                    </span>
                </Tooltip>
            ) : null}
            <Switch
                id={switchId}
                size="sm"
                checked={checked}
                disabled={toggle.isPending || cannotEnable || !game.valid}
                onCheckedChange={(enabled) => toggle.mutate({ gameId: game.id, modKey: mod.key, enabled })}
                aria-label={t('play.mods.toggle', { name: mod.name })}
            />
        </li>
    );
}
