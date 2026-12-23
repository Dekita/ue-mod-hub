/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/mods/MissingRequirements.tsx
* 
* Warns about the loaders and frameworks a local archive needs that are not installed.
* 
*/
import type { ModRequirement } from '@shared/types';
import { Inset } from '@/components/ui';
import { ExternalLink } from '@/components/safe';
import { useI18n } from '@/i18n';

/** Loaders and frameworks the archive needs that are not installed. Nothing when all are there. */
export function MissingRequirements({ needs }: { needs: readonly ModRequirement[] }) {
    const { t } = useI18n();
    const missing = needs.filter((r) => !r.installed);
    if (missing.length === 0) return null;
    return (
        <Inset role="alert" className="flex flex-col gap-1 border-warning-ink px-3.5 py-2.5" data-testid="missing-requirements">
            <p className="font-bold text-warning-ink">{t('mods.local.needsTitle')}</p>
            <ul className="flex flex-col gap-1 text-sm">
                {missing.map((r) => (
                    <li key={r.id} className="flex items-baseline gap-3">
                        <span className="min-w-0 flex-1 text-text">{t(r.kind === 'loader' ? 'mods.local.needsLoader' : 'mods.local.needsFramework', { name: r.name })}</span>
                        {r.nexus ? (
                            <ExternalLink
                                href={`https://www.nexusmods.com/${r.nexus.game}/mods/${r.nexus.modId}`}
                                className="shrink-0 font-bold text-acc-text hover:underline"
                            >
                                {t('mods.local.needsNexus')}
                            </ExternalLink>
                        ) : null}
                    </li>
                ))}
            </ul>
        </Inset>
    );
}
