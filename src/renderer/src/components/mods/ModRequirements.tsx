/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/mods/ModRequirements.tsx
*
* The "Requirements" a mod lists on Nexus Mods, checked against the game: installed, missing (with
* a way to get it: the required mod's details, the Play page for a mod loader, or its link), or
* hosted elsewhere (the app can't tell). Also the "install anyway?" question asked before a mod
* with missing requirements is installed.
*
*/
import type { ReactNode } from 'react';
import type { RequirementStatus } from '@shared/types';
import { BlockButton, Inset, confirm } from '@/components/ui';
import { PlainText, openExternal } from '@/components/safe';
import { useCommandQuery } from '@/data';
import { cn } from '@/lib/cn';
import { useI18n } from '@/i18n';

export interface ModRequirementsProps {
    gameId: string;
    modId: number;
    /** Opens a required mod's details in the app (same game). Without it, its Nexus page opens. */
    onOpenMod?: (modId: number) => void;
    /** Goes to where a mod loader is installed (the Play page). */
    onOpenLoaders?: () => void;
    /** Only the requirements that are not installed (the nxm prompt). */
    onlyMissing?: boolean;
    className?: string;
}

export function ModRequirements({ gameId, modId, onOpenMod, onOpenLoaders, onlyMissing, className }: ModRequirementsProps) {
    const { t } = useI18n();
    const query = useCommandQuery('mods.requirements', { gameId, modId }, { retry: false });
    const list = (query.data ?? []).filter((r) => !onlyMissing || r.installed === false);
    if (list.length === 0) return null;
    return (
        <div className={cn('flex flex-col gap-1.5', className)} data-requirements>
            <p className="text-sm font-bold text-heading">{t('mods.requirements.title')}</p>
            <Inset className="flex flex-col px-3 py-1">
                {list.map((req, i) => (
                    <RequirementRow key={`${req.name}-${i}`} req={req} onOpenMod={onOpenMod} onOpenLoaders={onOpenLoaders} first={i === 0} />
                ))}
            </Inset>
        </div>
    );
}

function RequirementRow({ req, onOpenMod, onOpenLoaders, first }: { req: RequirementStatus; onOpenMod?: (modId: number) => void; onOpenLoaders?: () => void; first: boolean }) {
    const { t } = useI18n();
    const status =
        req.installed === true
            ? { text: t('mods.requirements.installed'), tone: 'text-success-ink' }
            : req.installed === false
              ? { text: t(req.kind === 'loader' ? 'mods.requirements.loaderMissing' : 'mods.requirements.missing'), tone: 'text-warning-ink' }
              : { text: t('mods.requirements.elsewhere'), tone: 'text-muted' };
    let action: ReactNode = null;
    const page = req.nexus;
    if (req.installed === false && req.kind === 'mod' && page && onOpenMod) {
        action = <BlockButton size="xs" tooltip={t('tips.mods.requirementView')} title={t('mods.requirements.view')} onClick={() => onOpenMod(page.modId)} />;
    } else if (req.installed === false && req.kind === 'loader' && onOpenLoaders) {
        action = <BlockButton size="xs" tooltip={t('tips.mods.requirementLoader')} title={t('mods.requirements.getLoader')} onClick={onOpenLoaders} />;
    } else if (req.installed !== true && req.url) {
        const url = req.url;
        action = <BlockButton size="xs" tooltip={t('tips.mods.requirementLink')} title={t('mods.requirements.open')} onClick={() => void openExternal(url)} />;
    }
    return (
        <div className={cn('flex items-center gap-3 py-1.5', !first && 'border-t-2 border-edge')} data-requirement={req.kind}>
            <div className="min-w-0 flex-1">
                <PlainText text={req.name} lines={1} className="font-semibold text-text" />
                {req.notes ? <PlainText as="p" text={req.notes} lines={2} className="text-xs text-muted" /> : null}
            </div>
            <span className={cn('shrink-0 text-sm font-bold', status.tone)}>{status.text}</span>
            {action}
        </div>
    );
}

/** Asks before installing a mod whose requirements are not all installed; true to go ahead (also when there are none). */
export async function confirmMissingRequirements(t: ReturnType<typeof useI18n>['t'], name: string, requirements: readonly RequirementStatus[] | null | undefined): Promise<boolean> {
    const missing = (requirements ?? []).filter((r) => r.installed === false);
    if (missing.length === 0) return true;
    return confirm({
        title: t('mods.requirements.confirmTitle', { name }),
        description: t('mods.requirements.confirmBody', { count: missing.length }),
        body: (
            <ul className="flex max-h-40 flex-col gap-1 overflow-y-auto text-sm">
                {missing.map((r, i) => (
                    <li key={`${r.name}-${i}`} className="flex gap-2">
                        <PlainText text={r.name} className="min-w-0 flex-1 truncate font-semibold" />
                        <span className="shrink-0 text-warning-ink">{t(r.kind === 'loader' ? 'mods.requirements.loaderMissing' : 'mods.requirements.missing')}</span>
                    </li>
                ))}
            </ul>
        ),
        confirmLabel: t('mods.requirements.installAnyway'),
    });
}
