import { useState } from 'react';
import type { ReactNode } from 'react';
import type { InstalledMod, ModListPlan, ModListPlanItem } from '@shared/types';
import { BlockButton, Checkbox, Dialog, EmptyState, Facts, toast } from '@/components/ui';
import { ExternalLink, PlainText } from '@/components/safe';
import { useCommandMutation, useCommandQuery, useGames, useUiStore } from '@/data';
import { cn } from '@/lib/cn';
import { useT } from '@/i18n';
import type { TFunction } from '@/i18n';
import { nexusFileUrl } from './nexus';
import { summarizePlan } from './plan';
import type { PlanSummary } from './plan';

export interface PlanDialogProps {
    plan: ModListPlan | null;
    open: boolean;
    onOpenChange: (open: boolean) => void;
}

/**
 * Shows exactly what applying a mod list would install / update / keep / remove and which items
 * are blocked, then applies it as a background job. Nothing is removed unless the user ticks
 * "also remove" while looking at the list of mods it would remove.
 */
export function PlanDialog({ plan, open, onOpenChange }: PlanDialogProps) {
    if (!plan) return null;
    return <PlanDialogView key={plan.planId} plan={plan} open={open} onOpenChange={onOpenChange} />;
}

/** "Installs 3, updates 1, removes 2!" — what the apply block will do. */
function applySummary(t: TFunction, summary: PlanSummary, removeUnlisted: boolean): string {
    const parts = [
        summary.install.length ? t('mods.plan.does.install', { count: summary.install.length }) : null,
        summary.update.length ? t('mods.plan.does.update', { count: summary.update.length }) : null,
        summary.reenable.length ? t('mods.plan.does.reenable', { count: summary.reenable.length }) : null,
        removeUnlisted && summary.remove.length ? t('mods.plan.does.remove', { count: summary.remove.length }) : null,
    ].filter(Boolean);
    const text = parts.join(', ');
    return text ? `${text.charAt(0).toUpperCase()}${text.slice(1)}!` : '';
}

function PlanDialogView({ plan, open, onOpenChange }: { plan: ModListPlan; open: boolean; onOpenChange: (open: boolean) => void }) {
    const t = useT();
    const [removeUnlisted, setRemoveUnlisted] = useState(false);
    const game = (useGames().data ?? []).find((g) => g.id === plan.gameId) ?? null;
    const installed = useCommandQuery('mods.list', { gameId: plan.gameId }).data;
    const summary = summarizePlan(plan, removeUnlisted, installed);
    const apply = useCommandMutation('mods.applyPlan', {
        onSuccess: () => {
            toast.info(t('mods.plan.started'), { action: { label: t('activity.open'), onClick: () => useUiStore.getState().setActivityOpen(true) } });
            onOpenChange(false);
        },
    });
    const byModId = new Map((installed ?? []).filter((m) => m.nexus).map((m) => [m.nexus?.modId, m]));
    const skipBlocked = summary.blocked.length > 0;
    const canApply = summary.changes > 0 && (summary.canApplyAll || summary.canApplyPartial);

    const onApply = () => apply.mutate({ planId: plan.planId, removeUnlisted, skipBlocked: skipBlocked || undefined });

    return (
        <Dialog
            open={open}
            onOpenChange={onOpenChange}
            dismissible={!apply.isPending}
            size="lg"
            title={<PlainText text={plan.title} />}
            description={
                <Facts
                    data-testid="plan-counts"
                    parts={[
                        summary.install.length ? { em: t('mods.plan.counts.install', { count: summary.install.length }) } : null,
                        summary.update.length ? { em: t('mods.plan.counts.update', { count: summary.update.length }) } : null,
                        summary.keep.length ? t('mods.plan.counts.keep', { count: summary.keep.length }) : null,
                        summary.remove.length ? t('mods.plan.counts.remove', { count: summary.remove.length }) : null,
                        summary.blocked.length ? { em: t('mods.plan.counts.blocked', { count: summary.blocked.length }) } : null,
                        t('mods.plan.description'),
                    ]}
                />
            }
            footer={
                summary.changes > 0 ? (
                    <>
                        <BlockButton size="sm" className="min-w-[150px]" title={t('common.cancel')} onClick={() => onOpenChange(false)} disabled={apply.isPending} />
                        <BlockButton
                            size="sm"
                            variant={removeUnlisted && summary.remove.length ? 'danger' : 'accent'}
                            className="min-w-[240px]"
                            title={skipBlocked ? t('mods.plan.applyRest', { count: summary.changes }) : t('mods.plan.apply', { count: summary.changes })}
                            subtitle={applySummary(t, summary, removeUnlisted)}
                            loading={apply.isPending}
                            disabled={!canApply}
                            onClick={onApply}
                        />
                    </>
                ) : (
                    <BlockButton size="sm" variant="primary" className="min-w-[150px]" title={t('common.close')} onClick={() => onOpenChange(false)} />
                )
            }
            bodyClassName="flex flex-col gap-5"
        >
            {plan.items.length === 0 ? (
                <EmptyState size="sm" title={t('mods.plan.empty')} />
            ) : (
                <>
                    {summary.changes === 0 && summary.blocked.length === 0 ? (
                        <p>
                            <span className="font-extrabold text-heading">{t('mods.plan.nothing')}</span> <span className="text-muted">{t('mods.plan.nothingHint')}</span>
                        </p>
                    ) : null}

                    {summary.blocked.length ? (
                        <PlanGroup id="blocked" title={t('mods.plan.sections.blocked')} count={summary.blocked.length} role="alert" note={t('mods.plan.blockedBody')}>
                            {summary.blocked.map((item) => {
                                const url = game?.nexusSlug ? nexusFileUrl(game.nexusSlug, item.modId, item.fileId) : null;
                                return (
                                    <li key={item.modId} className="flex items-start gap-3 py-1.5">
                                        <div className="min-w-0 flex-1">
                                            <ItemName item={item} className="text-acc-text" />
                                            <PlainText as="p" text={item.blocked} className="text-sm text-acc-text opacity-90" />
                                        </div>
                                        {url ? (
                                            <ExternalLink href={url} className="shrink-0 text-sm font-bold text-acc-text hover:underline">
                                                {t('mods.plan.openNexus')}
                                            </ExternalLink>
                                        ) : null}
                                    </li>
                                );
                            })}
                        </PlanGroup>
                    ) : null}

                    <SimpleGroup id="install" title={t('mods.plan.sections.install')} items={summary.install} />
                    <SimpleGroup
                        id="update"
                        title={t('mods.plan.sections.update')}
                        items={summary.update}
                        meta={(item) => <VersionChange item={item} installed={byModId.get(item.modId)} />}
                    />
                    <SimpleGroup id="reenable" title={t('mods.plan.sections.reenable')} items={summary.reenable} />

                    {summary.remove.length ? (
                        <PlanGroup
                            id="remove"
                            title={t('mods.plan.sections.remove')}
                            count={summary.remove.length}
                            note={
                                <label className="flex cursor-pointer items-start gap-3 pt-1">
                                    <Checkbox checked={removeUnlisted} onCheckedChange={(v) => setRemoveUnlisted(v === true)} className="mt-0.5" disabled={apply.isPending} />
                                    <span>
                                        <span className="block font-bold text-heading">{t('mods.plan.removeUnlisted')}</span>
                                        <span className="block text-sm text-muted">{t('mods.plan.removeUnlistedHint', { count: summary.remove.length })}</span>
                                    </span>
                                </label>
                            }
                        >
                            {summary.remove.map((item) => (
                                <li key={item.modId} className="flex items-center gap-3 py-1">
                                    <ItemName item={item} className={cn('min-w-0 flex-1', removeUnlisted && 'text-danger-ink line-through')} />
                                    <span className={cn('shrink-0 text-sm font-bold', removeUnlisted ? 'text-danger-ink' : 'text-muted')}>
                                        {removeUnlisted ? t('mods.plan.willRemove') : t('mods.plan.staysInstalled')}
                                    </span>
                                </li>
                            ))}
                        </PlanGroup>
                    ) : null}

                    {summary.keep.length ? (
                        <details className="group" data-section="keep">
                            <summary className="flex cursor-pointer list-none items-center gap-2 rounded font-extrabold text-heading focus-visible:outline-3 focus-visible:outline-acc-text">
                                <span aria-hidden className="inline-block text-muted transition-transform group-open:rotate-90">
                                    ▸
                                </span>
                                {t('mods.plan.sections.keep')} <span className="font-normal text-muted tabular">· {summary.keep.length}</span>
                            </summary>
                            <ul className="mt-1.5 flex flex-col pl-5">
                                {summary.keep.map((item) => (
                                    <li key={item.modId} className="py-1">
                                        <ItemName item={item} className="text-muted" />
                                    </li>
                                ))}
                            </ul>
                        </details>
                    ) : null}
                </>
            )}
        </Dialog>
    );
}

function ItemName({ item, className }: { item: ModListPlanItem; className?: string }) {
    const t = useT();
    return (
        <span className={cn('flex min-w-0 items-baseline gap-2', className)}>
            <PlainText text={item.name || `#${item.modId}`} className="truncate font-semibold" />
            {item.version ? <span className="shrink-0 text-sm opacity-80 tabular">{t('mods.plan.version', { version: item.version })}</span> : null}
        </span>
    );
}

function VersionChange({ item, installed }: { item: ModListPlanItem; installed: InstalledMod | undefined }) {
    const t = useT();
    if (!installed || !item.version || installed.version === item.version) return null;
    return <span className="shrink-0 text-sm text-muted tabular">{t('mods.plan.versionChange', { from: installed.version, to: item.version })}</span>;
}

/** A plain headed list: "Installing · 3", an optional line under the heading, then the items. */
function PlanGroup({ id, title, count, note, role, children }: { id: string; title: string; count: number; note?: ReactNode; role?: 'alert'; children: ReactNode }) {
    return (
        <section aria-labelledby={`plan-${id}`} data-section={id} role={role} className="flex flex-col gap-1">
            <h3 id={`plan-${id}`} className={cn('font-extrabold', id === 'blocked' ? 'text-acc-text' : 'text-heading')}>
                {title} <span className="font-normal text-muted tabular">· {count}</span>
            </h3>
            {typeof note === 'string' ? <p className="text-sm text-muted">{note}</p> : note}
            <ul className="flex flex-col border-l-3 border-edge pl-3.5">{children}</ul>
        </section>
    );
}

function SimpleGroup({ id, title, items, meta }: { id: string; title: string; items: ModListPlanItem[]; meta?: (item: ModListPlanItem) => ReactNode }) {
    if (items.length === 0) return null;
    return (
        <PlanGroup id={id} title={title} count={items.length}>
            {items.map((item) => (
                <li key={item.modId} className="flex items-center gap-3 py-1">
                    <ItemName item={item} className="min-w-0 flex-1 text-text" />
                    {meta?.(item)}
                </li>
            ))}
        </PlanGroup>
    );
}
