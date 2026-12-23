/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/mods/PlanDialog.tsx
* 
* Shows a dialog previewing what applying a collection would do, so the user can look before anything changes.
* For an account that has to download the mods from their pages it also waits for those downloads.
* 
*/
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { CollectionPlan, CollectionPlanItem, CollectionPlanLoader, InstalledMod } from '@shared/types';
import { BlockButton, Checkbox, Dialog, EmptyState, Facts, ProgressBar } from '@/components/ui';
import { ExternalLink, PlainText, openExternal } from '@/components/safe';
import { stripBidiControls } from '@/components/safe/entities';
import { loaderShort } from '@/components/game/modloaders';
import { invokeCommand, useCommandMutation, useCommandQuery, useGames, usePlanDownloads } from '@/data';
import { cn } from '@/lib/cn';
import { useI18n } from '@/i18n';
import type { TFunction } from '@/i18n';
import { nexusFileUrl } from './nexus';
import { isRemovable, summarizePlan } from './plan';
import type { PlanSummary } from './plan';
import { toastJobStarted } from '@/components/shell/activity-toast';

export interface PlanDialogProps {
    plan: CollectionPlan | null;
    open: boolean;
    onOpenChange: (open: boolean) => void;
    /** The plan was handed to its job. */
    onApplied?: () => void;
}

/**
 * Shows exactly what applying a collection would do: what it says about itself, the mod loader it
 * expects, what is installed, updated and switched on or off, and which items are blocked. Then
 * applies it as a background job. Mods that are not in the collection are switched off; nothing is
 * removed unless the user ticks "remove them instead" while looking at the list of those mods.
 *
 * A collection from Nexus Mods also says what of it is not carried over, and lets the mods its author
 * marked optional be left out. Mods the account cannot download directly are listed with a block that
 * opens each one's page (one press per page, never on its own): while the dialog is open, main takes
 * the links that come back and downloads them, and the dialog counts them in.
 */
export function PlanDialog({ plan, open, onOpenChange, onApplied }: PlanDialogProps) {
    if (!plan) return null;
    return <PlanDialogView key={plan.planId} plan={plan} open={open} onOpenChange={onOpenChange} onApplied={onApplied} />;
}

const isWork = (item: CollectionPlanItem): boolean => item.action === 'install' || item.action === 'update';

/** "Installs UE4SS, installs 3, updates 1, turns 2 off" — what the apply block will do. */
function applySummary(t: TFunction, summary: PlanSummary, removeUnlisted: boolean): string {
    const removed = removeUnlisted ? summary.unlisted.filter(isRemovable) : [];
    const off = summary.switchOff.length + summary.unlisted.filter((item) => item.switch === 'off' && !removed.includes(item)).length;
    const parts = [
        ...summary.loaderInstalls.map((loader) => t('mods.plan.does.loader', { loader: loaderShort(t, loader.kind) })),
        summary.install.length ? t('mods.plan.does.install', { count: summary.install.length }) : null,
        summary.update.length ? t('mods.plan.does.update', { count: summary.update.length }) : null,
        summary.switchOn.length ? t('mods.plan.does.switchOn', { count: summary.switchOn.length }) : null,
        off ? t('mods.plan.does.switchOff', { count: off }) : null,
        removed.length ? t('mods.plan.does.remove', { count: removed.length }) : null,
    ].filter(Boolean);
    const text = parts.join(', ');
    return text ? `${text.charAt(0).toUpperCase()}${text.slice(1)}` : '';
}

/** What the plan says about one of the collection's loaders. */
function loaderLine(t: TFunction, loader: CollectionPlanLoader): string {
    const theirs = stripBidiControls(loader.version ?? '');
    switch (loader.state) {
        case 'install':
            return theirs ? t('mods.plan.loader.installMadeWith', { theirs }) : t('mods.plan.loader.install');
        case 'different':
            return t('mods.plan.loader.different', { theirs, yours: loader.installedVersion ?? '' });
        case 'needsLink':
            return t('mods.plan.loader.needsLink');
        default:
            return t('mods.plan.loader.unsupported');
    }
}

function PlanDialogView({ plan, open, onOpenChange, onApplied }: { plan: CollectionPlan; open: boolean; onOpenChange: (open: boolean) => void; onApplied?: () => void }) {
    const { t } = useI18n();
    const [removeUnlisted, setRemoveUnlisted] = useState(false);
    const [skipOptional, setSkipOptional] = useState(false);
    // The user asked for the collection to be applied as soon as the last download is in.
    const [armed, setArmed] = useState(false);
    const game = (useGames().data ?? []).find((g) => g.id === plan.gameId) ?? null;
    const installed = useCommandQuery('mods.list', { gameId: plan.gameId }).data;
    const downloads = usePlanDownloads((s) => s.byPlan[plan.planId]);
    const applied = useRef(false);
    const waits = plan.items.some((item) => item.manual && item.blocked !== null);
    // While the preview is open main takes the links of the files it waits for; closing it without applying ends that.
    useEffect(() => {
        if (!open || !waits) return;
        const { set, forget } = usePlanDownloads.getState();
        let over = false;
        invokeCommand('mods.watchPlan', { planId: plan.planId })
            .then((state) => (over ? undefined : set(state)))
            .catch(() => undefined);
        return () => {
            over = true;
            forget(plan.planId);
            if (!applied.current) invokeCommand('mods.unwatchPlan', { planId: plan.planId }).catch(() => undefined);
        };
    }, [open, waits, plan.planId]);
    const stateOf = (item: CollectionPlanItem) => downloads?.files.find((f) => f.modId === item.nexus?.modId && f.fileId === item.nexus.fileId)?.state ?? 'waiting';
    const optional = plan.items.filter((item) => item.optional && isWork(item));
    // The plan as it stands now: without the optional mods that were left out, and with what has been downloaded no longer blocked.
    const items = plan.items
        .filter((item) => !(skipOptional && optional.includes(item)))
        .map((item) => (item.manual && stateOf(item) === 'ready' ? { ...item, blocked: null, manual: false } : item));
    const summary = summarizePlan({ items, loaders: plan.loaders, canApply: !items.some((item) => isWork(item) && item.blocked !== null) }, removeUnlisted);
    const manualTotal = plan.items.filter((item) => item.manual && !(skipOptional && optional.includes(item))).length;
    const manualDone = manualTotal - summary.manual.length;
    const apply = useCommandMutation('mods.applyPlan', {
        onSuccess: () => {
            applied.current = true;
            toastJobStarted(t, t('mods.plan.started'));
            onOpenChange(false);
            onApplied?.();
        },
    });
    const byKey = new Map((installed ?? []).map((m) => [m.key, m]));
    const skipBlocked = summary.blocked.length + summary.manual.length > 0;
    const canApply = summary.changes > 0 && (summary.canApplyAll || summary.canApplyPartial);
    const removable = summary.unlisted.filter(isRemovable);
    const switched = summary.switchOn.length + summary.switchOff.length;
    const info = plan.info;
    const author = stripBidiControls(info?.author ?? '');
    const version = stripBidiControls(info?.version ?? '');
    const nexus = plan.nexus ?? null;
    const notCarried = nexus ? nexus.external.length + nexus.otherGames.length + nexus.deletedFiles : 0;
    const nothingListed = plan.items.length === 0 && summary.loaders.length === 0;

    const onApply = () => apply.mutate({ planId: plan.planId, removeUnlisted, skipBlocked: skipBlocked || undefined, skipOptional: (skipOptional && optional.length > 0) || undefined });
    // Armed, and the last download has arrived: apply, as the user asked.
    const due = armed && manualTotal > 0 && summary.manual.length === 0 && canApply && !apply.isPending && !applied.current;
    const applyNow = useRef(onApply);
    useEffect(() => {
        applyNow.current = onApply;
    });
    useEffect(() => {
        if (due) applyNow.current();
    }, [due]);
    const progress = t('mods.plan.manual.progress', { done: manualDone, total: manualTotal });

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
                        switched ? { em: t('mods.plan.counts.switched', { count: switched }) } : null,
                        summary.keep.length ? t('mods.plan.counts.keep', { count: summary.keep.length }) : null,
                        summary.unlisted.length ? t('mods.plan.counts.unlisted', { count: summary.unlisted.length }) : null,
                        summary.blocked.length ? { em: t('mods.plan.counts.blocked', { count: summary.blocked.length }) } : null,
                        summary.manual.length ? { em: t('mods.plan.counts.manual', { count: summary.manual.length }) } : null,
                        t('mods.plan.description'),
                    ]}
                />
            }
            footer={
                summary.manual.length > 0 ? (
                    // Downloads are still to come: apply what is here now, or have it applied once they are all in.
                    <>
                        <BlockButton size="md" title={t('common.cancel')} subtitle={t('mods.plan.manual.cancelSub')} onClick={() => onOpenChange(false)} disabled={apply.isPending} />
                        <BlockButton
                            size="md"
                            title={t('mods.plan.manual.applyRest')}
                            subtitle={summary.changes > 0 ? applySummary(t, summary, removeUnlisted) : t('mods.plan.manual.applyRestNone')}
                            loading={apply.isPending}
                            disabled={!canApply}
                            onClick={onApply}
                        />
                        <BlockButton size="md" variant="accent" title={t(armed ? 'mods.plan.manual.waiting' : 'mods.plan.manual.applyWhenDone')} subtitle={progress} disabled={armed || apply.isPending} onClick={() => setArmed(true)} />
                    </>
                ) : summary.changes > 0 ? (
                    <>
                        <BlockButton size="md" title={t('common.cancel')} onClick={() => onOpenChange(false)} disabled={apply.isPending} />
                        <BlockButton
                            size="md"
                            variant={removeUnlisted && removable.length ? 'danger' : 'accent'}
                            title={skipBlocked ? t('mods.plan.applyRest', { count: summary.changes }) : t('mods.plan.apply', { count: summary.changes })}
                            subtitle={applySummary(t, summary, removeUnlisted)}
                            loading={apply.isPending}
                            disabled={!canApply}
                            onClick={onApply}
                        />
                    </>
                ) : (
                    <BlockButton size="sm" title={t('common.close')} onClick={() => onOpenChange(false)} />
                )
            }
            bodyClassName="flex flex-col gap-5"
        >
            {info && (author || version || info.description) ? (
                <section data-section="about" className="flex flex-col gap-1">
                    <Facts
                        parts={[
                            author ? t('mods.plan.about.by', { author }) : null,
                            nexus ? t('mods.plan.nexus.revision', { revision: nexus.revision }) : version ? t('mods.plan.about.version', { version }) : null,
                            nexus?.adult ? t('mods.browse.adult') : null,
                            nexus ? (
                                <ExternalLink key="page" href={nexus.url} className="font-bold text-acc-text hover:underline">
                                    {t('mods.plan.nexus.view')}
                                </ExternalLink>
                            ) : null,
                        ]}
                    />
                    {info.description ? <PlainText as="p" text={info.description} preserveLines className="text-muted" /> : null}
                    {nexus && nexus.latestRevision !== null && nexus.latestRevision > nexus.revision ? <p className="text-sm text-muted">{t('mods.plan.nexus.newer', { latest: nexus.latestRevision, revision: nexus.revision })}</p> : null}
                </section>
            ) : null}

            {nexus && notCarried === 0 ? (
                <p className="text-sm text-muted" data-section="notCarried">
                    {t('mods.plan.nexus.bundle')}
                </p>
            ) : null}
            {nexus && notCarried > 0 ? (
                <PlanGroup id="notCarried" title={t('mods.plan.nexus.notCarried')} count={notCarried} note={t('mods.plan.nexus.bundle')}>
                    {nexus.external.map((resource, index) => (
                        <li key={`external-${index}`} className="flex items-start gap-3 py-1">
                            <div className="min-w-0 flex-1">
                                <PlainText text={resource.name} className="font-semibold text-text" />
                                <p className="text-sm text-muted">{t(resource.optional ? 'mods.plan.nexus.externalOptional' : 'mods.plan.nexus.external')}</p>
                            </div>
                            {resource.url ? (
                                <ExternalLink href={resource.url} className="shrink-0 text-sm font-bold text-acc-text hover:underline">
                                    {t('mods.plan.nexus.openExternal')}
                                </ExternalLink>
                            ) : null}
                        </li>
                    ))}
                    {nexus.deletedFiles > 0 ? <li className="py-1 text-text">{t('mods.plan.nexus.deleted', { count: nexus.deletedFiles })}</li> : null}
                    {nexus.otherGames.map((name, index) => (
                        <li key={`other-${index}`} className="py-1">
                            <PlainText text={name} className="font-semibold text-text" />
                            <p className="text-sm text-muted">{t('mods.plan.nexus.otherGame')}</p>
                        </li>
                    ))}
                </PlanGroup>
            ) : null}

            {optional.length > 0 ? (
                <label className="flex cursor-pointer items-start gap-3" data-section="optional">
                    <Checkbox checked={skipOptional} onCheckedChange={(v) => setSkipOptional(v === true)} className="mt-0.5" disabled={apply.isPending} />
                    <span>
                        <span className="block font-bold text-heading">{t('mods.plan.optional.skip')}</span>
                        <span className="block text-sm text-muted">{t('mods.plan.optional.skipHint', { count: optional.length })}</span>
                    </span>
                </label>
            ) : null}

            {nothingListed ? (
                <EmptyState size="sm" title={t('mods.plan.empty')} />
            ) : (
                <>
                    {summary.changes === 0 && summary.blocked.length === 0 && summary.manual.length === 0 ? (
                        <p>
                            <span className="font-extrabold text-heading">{t('mods.plan.nothing')}</span> <span className="text-muted">{t('mods.plan.nothingHint')}</span>
                        </p>
                    ) : null}

                    {summary.loaders.length ? (
                        <PlanGroup id="loaders" title={t('mods.plan.sections.loaders')} count={summary.loaders.length}>
                            {summary.loaders.map((loader) => (
                                <li key={loader.kind} className="py-1.5" data-loader={loader.kind} data-state={loader.state}>
                                    <span className="font-semibold text-text">{loaderShort(t, loader.kind)}</span>
                                    <p className="text-sm text-muted">{loaderLine(t, loader)}</p>
                                </li>
                            ))}
                        </PlanGroup>
                    ) : null}

                    {summary.blocked.length ? (
                        <PlanGroup id="blocked" title={t('mods.plan.sections.blocked')} count={summary.blocked.length} role="alert" note={t('mods.plan.blockedBody')}>
                            {summary.blocked.map((item) => {
                                const url = game?.nexusSlug && item.nexus ? nexusFileUrl(game.nexusSlug, item.nexus.modId, item.nexus.fileId) : null;
                                return (
                                    <li key={item.modKey} className="flex items-start gap-3 py-1.5">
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

                    {manualTotal > 0 && (summary.manual.length > 0 || downloads) ? (
                        <PlanGroup id="manual" title={t('mods.plan.sections.manual')} count={summary.manual.length} note={t('mods.plan.manual.body')}>
                            <li className="py-1.5">
                                <p className="text-sm font-bold text-heading tabular" aria-live="polite">
                                    {progress}
                                </p>
                                <ProgressBar value={manualTotal ? manualDone / manualTotal : 0} size="xs" tone="accent" label={progress} className="mt-1" />
                            </li>
                            {summary.manual.map((item) => {
                                const url = game?.nexusSlug && item.nexus ? nexusFileUrl(game.nexusSlug, item.nexus.modId, item.nexus.fileId) : null;
                                const downloading = stateOf(item) === 'downloading';
                                return (
                                    <li key={item.modKey} className="flex items-center gap-3 py-1.5" data-state={stateOf(item)}>
                                        <ItemName item={item} className="min-w-0 flex-1 text-text" />
                                        <Optional item={item} />
                                        {downloading ? <span className="shrink-0 text-sm font-bold text-muted">{t('mods.plan.manual.downloading')}</span> : null}
                                        {url ? (
                                            <BlockButton size="xs" tooltip={t('tips.mods.openFilesPage')} title={t('mods.plan.manual.open')} disabled={downloading || apply.isPending} onClick={() => void openExternal(url)} />
                                        ) : null}
                                    </li>
                                );
                            })}
                        </PlanGroup>
                    ) : null}

                    <SimpleGroup
                        id="install"
                        title={t('mods.plan.sections.install')}
                        items={summary.install}
                        meta={(item) => (
                            <>
                                <Optional item={item} />
                                <SwitchedOff item={item} />
                            </>
                        )}
                    />
                    <SimpleGroup
                        id="update"
                        title={t('mods.plan.sections.update')}
                        items={summary.update}
                        meta={(item) => (
                            <>
                                <VersionChange item={item} installed={byKey.get(item.modKey)} />
                                <SwitchedOff item={item} />
                            </>
                        )}
                    />
                    <SimpleGroup id="switchOn" title={t('mods.plan.sections.switchOn')} items={summary.switchOn} />
                    <SimpleGroup id="switchOff" title={t('mods.plan.sections.switchOff')} items={summary.switchOff} />
                    <SimpleGroup id="missing" title={t('mods.plan.sections.missing')} items={summary.missing} note={t('mods.plan.missingBody')} />

                    {summary.unlisted.length ? (
                        <PlanGroup
                            id="unlisted"
                            title={t('mods.plan.sections.unlisted')}
                            count={summary.unlisted.length}
                            note={
                                removable.length ? (
                                    <label className="flex cursor-pointer items-start gap-3 pt-1">
                                        <Checkbox checked={removeUnlisted} onCheckedChange={(v) => setRemoveUnlisted(v === true)} className="mt-0.5" disabled={apply.isPending} />
                                        <span>
                                            <span className="block font-bold text-heading">{t('mods.plan.removeUnlisted')}</span>
                                            <span className="block text-sm text-muted">{t('mods.plan.removeUnlistedHint', { count: removable.length })}</span>
                                        </span>
                                    </label>
                                ) : (
                                    t('mods.plan.unlistedHint', { count: summary.unlisted.length })
                                )
                            }
                        >
                            {summary.unlisted.map((item) => {
                                const removed = removeUnlisted && isRemovable(item);
                                return (
                                    <li key={item.modKey} className="flex items-center gap-3 py-1">
                                        <ItemName item={item} className={cn('min-w-0 flex-1', removed && 'text-danger-ink line-through')} />
                                        <span className={cn('shrink-0 text-sm font-bold', removed ? 'text-danger-ink' : 'text-muted')}>
                                            {removed ? t('mods.plan.willRemove') : item.switch === 'off' ? t('mods.plan.switchedOff') : t('mods.plan.staysOff')}
                                        </span>
                                    </li>
                                );
                            })}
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
                                    <li key={item.modKey} className="py-1">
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

function ItemName({ item, className }: { item: CollectionPlanItem; className?: string }) {
    const { t } = useI18n();
    return (
        <span className={cn('flex min-w-0 items-baseline gap-2', className)}>
            <PlainText text={item.name || (item.nexus ? t('common.modNumber', { id: item.nexus.modId }) : item.modKey)} className="truncate font-semibold" />
            {item.version ? <span className="shrink-0 text-sm opacity-80 tabular">{t('mods.plan.version', { version: stripBidiControls(item.version) })}</span> : null}
        </span>
    );
}

function VersionChange({ item, installed }: { item: CollectionPlanItem; installed: InstalledMod | undefined }) {
    const { t } = useI18n();
    if (!installed || !item.version || installed.version === item.version) return null;
    return <span className="shrink-0 text-sm text-muted tabular">{t('mods.plan.versionChange', { from: installed.version, to: stripBidiControls(item.version) })}</span>;
}

/** On a mod the collection's author marked optional. */
function Optional({ item }: { item: CollectionPlanItem }) {
    const { t } = useI18n();
    return item.optional ? <span className="shrink-0 text-sm text-muted">{t('mods.plan.optional.mark')}</span> : null;
}

/** On a mod the collection installs or updates but has switched off. */
function SwitchedOff({ item }: { item: CollectionPlanItem }) {
    const { t } = useI18n();
    if (item.enabled) return null;
    return <span className="shrink-0 text-sm text-muted">{item.action === 'install' ? t('mods.plan.installedOff') : t('mods.plan.switchedOff')}</span>;
}

/** A plain headed list: "Installing · 3", an optional line under the heading, then the items. */
function PlanGroup({ id, title, count, note, role, children }: { id: string; title: string; count: number; note?: ReactNode; role?: 'alert'; children: ReactNode }) {
    return (
        <section aria-labelledby={`plan-${id}`} data-section={id} role={role} className="flex flex-col gap-1">
            <h3 id={`plan-${id}`} className={cn('umh-h3', id === 'blocked' ? 'text-acc-text' : 'text-heading')}>
                {title} <span className="font-normal text-muted tabular">· {count}</span>
            </h3>
            {typeof note === 'string' ? <p className="text-sm text-muted">{note}</p> : note}
            <ul className="flex flex-col border-l-3 border-edge pl-3.5">{children}</ul>
        </section>
    );
}

function SimpleGroup({ id, title, items, note, meta }: { id: string; title: string; items: CollectionPlanItem[]; note?: string; meta?: (item: CollectionPlanItem) => ReactNode }) {
    if (items.length === 0) return null;
    return (
        <PlanGroup id={id} title={title} count={items.length} note={note}>
            {items.map((item) => (
                <li key={item.modKey} className="flex items-center gap-3 py-1">
                    <ItemName item={item} className="min-w-0 flex-1 text-text" />
                    {meta?.(item)}
                </li>
            ))}
        </PlanGroup>
    );
}
