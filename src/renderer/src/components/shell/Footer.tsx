import { Link } from 'react-router-dom';
import { useState } from 'react';
import { openExternal } from '@/components/safe';
import { ProgressBar } from '@/components/ui';
import { useCommandQuery, useNexusState } from '@/data';
import { safeImageUrl } from '@/lib/safe-url';
import { useI18n } from '@/i18n';
import { JobsButton } from './Jobs';

export const DISCORD_URL = 'https://discord.gg/WyTdramBkm';

/** Avatar + Nexus name + requests meter · Discord (+ running tasks) · "N Users Today!". */
export function Footer() {
    const { t } = useI18n();
    const users = useCommandQuery('app.userCount').data;
    return (
        <footer className="relative z-20 grid h-[var(--footer-h)] shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-4 border-t-3 border-edge bg-[color-mix(in_oklab,var(--c-nav)_90%,transparent)] px-7 text-sm text-muted">
            <NexusIdentity />
            <div className="flex items-center gap-4">
                <button
                    type="button"
                    onClick={() => void openExternal(DISCORD_URL)}
                    aria-label={t('footer.discord')}
                    title={t('footer.discord')}
                    className="grid size-10 place-items-center rounded-md text-muted transition-colors duration-150 hover:text-heading"
                >
                    <svg viewBox="0 0 24 24" fill="currentColor" className="size-[26px]" aria-hidden>
                        <path d="M19.5 5.3A17 17 0 0015.4 4l-.5 1a15 15 0 00-5.8 0l-.5-1a17 17 0 00-4.1 1.3C2 9.2 1.3 13 1.6 16.8a17 17 0 005 2.6l1.1-1.8a11 11 0 01-1.7-.8l.4-.3a12 12 0 0011.2 0l.4.3c-.5.3-1.1.6-1.7.8l1.1 1.8a17 17 0 005-2.6c.4-4.4-.7-8.2-2.9-11.5zM8.7 14.5c-1 0-1.8-.9-1.8-2s.8-2 1.8-2 1.8.9 1.8 2-.8 2-1.8 2zm6.6 0c-1 0-1.8-.9-1.8-2s.8-2 1.8-2 1.8.9 1.8 2-.8 2-1.8 2z" />
                    </svg>
                </button>
                <JobsButton />
            </div>
            <div className="truncate text-right">{typeof users === 'number' ? t('footer.usersToday', { count: users }) : t('footer.usersUnknown')}</div>
        </footer>
    );
}

function NexusIdentity() {
    const { t, locale } = useI18n();
    const nexus = useNexusState().data;
    const account = nexus?.account ?? null;
    const limits = nexus?.rateLimits ?? null;
    const [avatarFailed, setAvatarFailed] = useState(false);
    const avatar = account?.avatarUrl && !avatarFailed ? safeImageUrl(account.avatarUrl) : null;
    const fmt = (n: number | null | undefined) => (typeof n === 'number' ? new Intl.NumberFormat(locale).format(n) : '—');
    const meter = limits?.dailyRemaining !== null && limits?.dailyRemaining !== undefined && limits.dailyLimit ? limits.dailyRemaining / limits.dailyLimit : null;
    const requests = t('footer.requests', { hourly: fmt(limits?.hourlyRemaining), daily: fmt(limits?.dailyRemaining) });

    return (
        <Link to="/settings/nexus" className="group flex max-w-full min-w-0 items-center gap-2.5 justify-self-start rounded-md py-1 pr-2">
            <span className="grid size-[38px] shrink-0 place-items-center overflow-hidden rounded-full border-3 border-acc-hi bg-pri text-[15px] font-extrabold text-on-pri">
                {avatar ? (
                    <img src={avatar} alt="" referrerPolicy="no-referrer" className="size-full object-cover" onError={() => setAvatarFailed(true)} draggable={false} />
                ) : (
                    (account?.name.trim()[0]?.toUpperCase() ?? '?')
                )}
            </span>
            <span className="min-w-0">
                <span className="block truncate font-bold text-heading group-hover:underline">{account?.name ?? t('footer.notConnected')}</span>
                {account ? (
                    <span className="flex items-center gap-2 tabular" title={requests}>
                        <ProgressBar value={meter} size="xs" label={requests} className="w-[120px] shrink-0" />
                        <span className="whitespace-nowrap">
                            {fmt(limits?.hourlyRemaining)} / {fmt(limits?.dailyRemaining)}
                        </span>
                    </span>
                ) : (
                    <span className="block truncate">{t('footer.connect')}</span>
                )}
            </span>
        </Link>
    );
}
