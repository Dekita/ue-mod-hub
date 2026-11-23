import { useState } from 'react';
import type { ReactNode } from 'react';
import { ArrowUpCircle, Ban, ChevronRight, CircleCheck, Download, ListChecks, Power, Trash2 } from 'lucide-react';
import type { InstalledMod, ModListPlan, ModListPlanItem } from '@shared/types';
import { Badge, Button, Checkbox, Dialog, EmptyState, toast } from '@/components/ui';
import type { IconComponent, Tone } from '@/components/ui';
import { ExternalLink, PlainText } from '@/components/safe';
import { useCommandMutation, useCommandQuery, useGames, useUiStore } from '@/data';
import { cn } from '@/lib/cn';
import { useT } from '@/i18n';
import { nexusFileUrl } from './nexus';
import { summarizePlan } from './plan';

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
            description={t('mods.plan.description')}
            footer={
                summary.changes > 0 ? (
                    <>
                        <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={apply.isPending}>
                            {t('common.cancel')}
                        </Button>
                        <Button
                            variant={removeUnlisted && summary.remove.length ? 'danger' : 'primary'}
                            icon={ListChecks}
                            loading={apply.isPending}
                            disabled={!canApply}
                            onClick={onApply}
                        >
                            {skipBlocked ? t('mods.plan.applyRest', { count: summary.changes }) : t('mods.plan.apply', { count: summary.changes })}
                        </Button>
                    </>
                ) : (
                    <Button variant="primary" onClick={() => onOpenChange(false)}>
                        {t('common.close')}
                    </Button>
                )
            }
        >
            {plan.items.length === 0 ? (
                <EmptyState size="sm" icon={ListChecks} title={t('mods.plan.empty')} />
            ) : (
                <div className="flex flex-col gap-4">
                    <div className="flex flex-wrap gap-1.5" data-testid="plan-counts">
                        {summary.install.length ? <Badge tone="primary">{t('mods.plan.counts.install', { count: summary.install.length })}</Badge> : null}
                        {summary.update.length ? <Badge tone="info">{t('mods.plan.counts.update', { count: summary.update.length })}</Badge> : null}
                        {summary.keep.length ? <Badge>{t('mods.plan.counts.keep', { count: summary.keep.length })}</Badge> : null}
                        {summary.remove.length ? <Badge tone="warning">{t('mods.plan.counts.remove', { count: summary.remove.length })}</Badge> : null}
                        {summary.blocked.length ? <Badge tone="danger">{t('mods.plan.counts.blocked', { count: summary.blocked.length })}</Badge> : null}
                    </div>

                    {summary.blocked.length ? (
                        <section role="alert" aria-labelledby="plan-blocked" className="rounded-lg border border-danger/40 bg-danger/10 p-3" data-section="blocked">
                            <h3 id="plan-blocked" className="flex items-center gap-2 text-sm font-semibold text-danger-ink">
                                <Ban className="size-4" aria-hidden />
                                {t('mods.plan.blockedTitle', { count: summary.blocked.length })}
                            </h3>
                            <p className="mt-0.5 text-xs text-fg-muted">{t('mods.plan.blockedBody')}</p>
                            <ul className="mt-2 flex flex-col divide-y divide-danger/20">
                                {summary.blocked.map((item) => {
                                    const url = game?.nexusSlug ? nexusFileUrl(game.nexusSlug, item.modId, item.fileId) : null;
                                    return (
                                        <li key={item.modId} className="flex items-start gap-3 py-2 first:pt-1 last:pb-0">
                                            <div className="min-w-0 flex-1">
                                                <ItemName item={item} />
                                                <PlainText as="p" text={item.blocked} className="mt-0.5 text-xs text-danger-ink" />
                                            </div>
                                            {url ? (
                                                <ExternalLink href={url} className="shrink-0 text-xs font-medium text-primary-ink hover:underline">
                                                    {t('mods.plan.openNexus')}
                                                </ExternalLink>
                                            ) : null}
                                        </li>
                                    );
                                })}
                            </ul>
                        </section>
                    ) : null}

                    {summary.changes === 0 && summary.blocked.length === 0 ? (
                        <div className="flex items-center gap-3 rounded-lg border border-success/35 bg-success/10 p-3">
                            <CircleCheck className="size-5 shrink-0 text-success-ink" aria-hidden />
                            <div>
                                <p className="text-sm font-medium text-fg">{t('mods.plan.nothing')}</p>
                                <p className="text-xs text-fg-muted">{t('mods.plan.nothingHint')}</p>
                            </div>
                        </div>
                    ) : null}

                    <PlanSection id="install" icon={Download} tone="primary" title={t('mods.plan.sections.install')} items={summary.install} />
                    <PlanSection
                        id="update"
                        icon={ArrowUpCircle}
                        tone="info"
                        title={t('mods.plan.sections.update')}
                        items={summary.update}
                        meta={(item) => <VersionChange item={item} installed={byModId.get(item.modId)} />}
                    />
                    <PlanSection id="reenable" icon={Power} tone="success" title={t('mods.plan.sections.reenable')} items={summary.reenable} />

                    {summary.remove.length ? (
                        <section aria-labelledby="plan-remove" data-section="remove" className="rounded-lg border border-line bg-surface-2/60 p-3">
                            <h3 id="plan-remove" className="flex items-center gap-2 text-sm font-semibold text-fg">
                                <Trash2 className={cn('size-4', removeUnlisted ? 'text-danger-ink' : 'text-fg-subtle')} aria-hidden />
                                {t('mods.plan.sections.remove')}
                                <span className="text-fg-subtle tabular">{summary.remove.length}</span>
                            </h3>
                            <label className="mt-2 flex cursor-pointer items-start gap-2.5">
                                <Checkbox checked={removeUnlisted} onCheckedChange={(v) => setRemoveUnlisted(v === true)} className="mt-0.5" disabled={apply.isPending} />
                                <span>
                                    <span className="block text-sm font-medium text-fg">{t('mods.plan.removeUnlisted')}</span>
                                    <span className="block text-xs text-fg-muted">{t('mods.plan.removeUnlistedHint', { count: summary.remove.length })}</span>
                                </span>
                            </label>
                            <ul className="mt-2 flex flex-col gap-1">
                                {summary.remove.map((item) => (
                                    <li key={item.modId} className="flex items-center gap-2 rounded-md px-2 py-1.5 odd:bg-surface-0/40">
                                        <ItemName item={item} className={cn('min-w-0 flex-1', removeUnlisted && 'text-danger-ink line-through decoration-danger/50')} />
                                        <Badge tone={removeUnlisted ? 'danger' : 'neutral'}>{removeUnlisted ? t('mods.plan.willRemove') : t('mods.plan.staysInstalled')}</Badge>
                                    </li>
                                ))}
                            </ul>
                        </section>
                    ) : null}

                    {summary.keep.length ? (
                        <details className="group rounded-lg border border-line" data-section="keep">
                            <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-fg-muted hover:text-fg focus-visible:outline-2 focus-visible:outline-focus">
                                <ChevronRight className="size-4 transition-transform group-open:rotate-90" aria-hidden />
                                {t('mods.plan.sections.keep')}
                                <span className="text-fg-subtle tabular">{summary.keep.length}</span>
                            </summary>
                            <ul className="flex flex-col gap-1 px-3 pb-3">
                                {summary.keep.map((item) => (
                                    <li key={item.modId} className="flex items-center gap-2 px-2 py-1">
                                        <CircleCheck className="size-3.5 shrink-0 text-success-ink" aria-hidden />
                                        <ItemName item={item} className="min-w-0 flex-1" />
                                    </li>
                                ))}
                            </ul>
                        </details>
                    ) : null}
                </div>
            )}
        </Dialog>
    );
}

function ItemName({ item, className }: { item: ModListPlanItem; className?: string }) {
    const t = useT();
    return (
        <span className={cn('flex min-w-0 items-center gap-2 text-sm', className)}>
            <PlainText text={item.name || `#${item.modId}`} className="truncate font-medium" />
            {item.version ? <span className="shrink-0 text-xs text-fg-subtle tabular">{t('mods.plan.version', { version: item.version })}</span> : null}
        </span>
    );
}

function VersionChange({ item, installed }: { item: ModListPlanItem; installed: InstalledMod | undefined }) {
    const t = useT();
    if (!installed || !item.version || installed.version === item.version) return null;
    return <span className="shrink-0 text-xs text-fg-muted tabular">{t('mods.plan.versionChange', { from: installed.version, to: item.version })}</span>;
}

const TONE_TEXT: Record<Extract<Tone, 'primary' | 'info' | 'success'>, string> = {
    primary: 'text-primary-ink',
    info: 'text-info-ink',
    success: 'text-success-ink',
};

function PlanSection({
    id,
    icon: Icon,
    tone,
    title,
    items,
    meta,
}: {
    id: string;
    icon: IconComponent;
    tone: keyof typeof TONE_TEXT;
    title: string;
    items: ModListPlanItem[];
    meta?: (item: ModListPlanItem) => ReactNode;
}) {
    if (items.length === 0) return null;
    return (
        <section aria-labelledby={`plan-${id}`} data-section={id}>
            <h3 id={`plan-${id}`} className="mb-1.5 flex items-center gap-2 text-sm font-semibold text-fg">
                <Icon className={cn('size-4', TONE_TEXT[tone])} aria-hidden />
                {title}
                <span className="text-fg-subtle tabular">{items.length}</span>
            </h3>
            <ul className="flex flex-col gap-1">
                {items.map((item) => (
                    <li key={item.modId} className="flex items-center gap-2 rounded-md bg-surface-2/70 px-3 py-1.5">
                        <ItemName item={item} className="min-w-0 flex-1" />
                        {meta?.(item)}
                    </li>
                ))}
            </ul>
        </section>
    );
}
