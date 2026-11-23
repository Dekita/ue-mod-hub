import type { InstalledMod, ModListPlan, ModListPlanItem } from '@shared/types';

export interface PlanSummary {
    /** Will be downloaded and installed. */
    install: ModListPlanItem[];
    /** Installed with a different file; will be replaced. */
    update: ModListPlanItem[];
    /** Already installed with the listed file. */
    keep: ModListPlanItem[];
    /** Kept items that are currently disabled; applying turns them back on. */
    reenable: ModListPlanItem[];
    /** Installed but not in the list: removed only when `removeUnlisted`. */
    remove: ModListPlanItem[];
    /** Install/update items that cannot be applied, with `blocked` set. */
    blocked: ModListPlanItem[];
    /** Number of mods that change on disk if applied with the given options. */
    changes: number;
    /** True when applying is possible without skipping anything. */
    canApplyAll: boolean;
    /** True when blocked items exist but the rest can still be applied. */
    canApplyPartial: boolean;
}

const byName = (a: ModListPlanItem, b: ModListPlanItem) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });

/**
 * Groups a plan for display. Pure.
 *  - `removeUnlisted` decides whether `remove` items count as changes (main only removes them then).
 *  - `installed` (optional) lets kept-but-disabled mods count as changes, since applying re-enables them.
 */
export function summarizePlan(
    plan: Pick<ModListPlan, 'items' | 'canApply'>,
    removeUnlisted: boolean,
    installed: readonly Pick<InstalledMod, 'nexus' | 'enabled'>[] = [],
): PlanSummary {
    const install: ModListPlanItem[] = [];
    const update: ModListPlanItem[] = [];
    const keep: ModListPlanItem[] = [];
    const remove: ModListPlanItem[] = [];
    const blocked: ModListPlanItem[] = [];
    for (const item of plan.items) {
        if (item.blocked !== null && (item.action === 'install' || item.action === 'update')) blocked.push(item);
        else if (item.action === 'install') install.push(item);
        else if (item.action === 'update') update.push(item);
        else if (item.action === 'keep') keep.push(item);
        else remove.push(item);
    }
    for (const list of [install, update, keep, remove, blocked]) list.sort(byName);
    const disabled = new Set(installed.filter((m) => m.nexus && !m.enabled).map((m) => m.nexus?.modId));
    const reenable = keep.filter((item) => disabled.has(item.modId));
    const changes = install.length + update.length + reenable.length + (removeUnlisted ? remove.length : 0);
    return {
        install,
        update,
        keep,
        reenable,
        remove,
        blocked,
        changes,
        canApplyAll: plan.canApply && blocked.length === 0 && changes > 0,
        canApplyPartial: blocked.length > 0 && changes > 0,
    };
}
