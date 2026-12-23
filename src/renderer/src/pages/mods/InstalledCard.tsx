/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/mods/InstalledCard.tsx
* 
* Card for one installed mod with its status flag (installing, problem, update, off) and enable switch.
* 
*/
import { memo } from 'react';
import type { InstalledMod, Job, ModloaderKind, ModUpdate, VerifyReport } from '@shared/types';
import { loaderShort } from '@/components/game/modloaders';
import { InstalledSwitch } from '@/components/mods/ManageInstalled';
import { ModCard } from '@/components/mods/ModCard';
import type { ModFlag } from '@/components/mods/ModCard';
import { targetLabel } from '@/components/mods/targets';
import { formatPercent, formatRelative } from '@/lib/format';
import { useI18n } from '@/i18n';
import { modProblem } from './installed-logic';

interface InstalledCardProps {
    mod: InstalledMod;
    gameId: string;
    update: ModUpdate | undefined;
    issue: VerifyReport | undefined;
    /** The running job on this mod (see `installedModJobs`): its install, update or repair. */
    job: Job | undefined;
    missingLoaders: ReadonlySet<ModloaderKind>;
    /** Opens the Nexus details modal (absent when the game has no Nexus page). */
    onOpenDetails?: (modId: number) => void;
    onLocalDetails: (mod: InstalledMod) => void;
}

/** One installed mod. Memoised: unchanged mods keep their object identity across refetches. */
export const InstalledCard = memo(function InstalledCard({ mod, gameId, update, issue, job, missingLoaders, onOpenDetails, onLocalDetails }: InstalledCardProps) {
    const { t, locale } = useI18n();
    const progress = typeof job?.progress === 'number' ? job.progress : null;

    const problem = modProblem(mod, issue, missingLoaders);
    let flag: ModFlag;
    if (job) flag = { tone: 'busy', label: progress !== null ? t('mods.card.installingPercent', { percent: formatPercent(progress, locale) }) : t('mods.card.installing'), progress };
    else if (problem?.kind === 'filesMissing') flag = { tone: 'warn', label: t('mods.row.filesMissing', { count: problem.count }) };
    else if (problem?.kind === 'filesModified') flag = { tone: 'warn', label: t('mods.row.filesModified', { count: problem.count }) };
    else if (problem?.kind === 'archiveMissing') flag = { tone: 'warn', label: t('mods.card.archiveMissing') };
    else if (problem?.kind === 'needsLoader') flag = { tone: 'warn', label: t('mods.row.needsLoader', { loader: loaderShort(t, problem.loader) }) };
    else if (update) flag = { tone: 'update', label: t('mods.card.update', { version: update.latestVersion }) };
    else if (!mod.enabled) flag = { tone: 'off', label: t('mods.card.off') };
    else flag = { tone: 'installed', label: mod.version ? t('mods.card.installedVersion', { version: mod.version }) : t('mods.card.installed') };
    flag.control = <InstalledSwitch gameId={gameId} mod={mod} />;

    const source = mod.source === 'nexus' ? t('app.nexus') : t('mods.row.local');
    return (
        <ModCard
            pictureUrl={mod.pictureUrl}
            name={mod.name}
            by={`${source} · ${targetLabel(t, mod.target)}`}
            summary={mod.summary}
            meta={`${t('mods.row.files', { count: mod.fileCount })} · ${t('mods.row.installedAt', { time: formatRelative(mod.installedAt, locale) })}`}
            flag={flag}
            muted={!mod.enabled}
            onOpen={() => (mod.nexus && onOpenDetails ? onOpenDetails(mod.nexus.modId) : onLocalDetails(mod))}
        />
    );
});
