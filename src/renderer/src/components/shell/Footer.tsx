/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/shell/Footer.tsx
* 
* Footer bar with the Nexus account and requests left, the Discord link and the user count.
* 
*/
import { Link } from 'react-router-dom';
import { useState } from 'react';
import { openExternal } from '@/components/safe';
import { DiscordIcon, Tooltip } from '@/components/ui';
import { useCommandQuery, useNexusState } from '@/data';
import { nexusImageUrl } from '@/lib/safe-url';
import { useI18n } from '@/i18n';
import { PROJECT_LINKS } from '@shared/links';
import { formatNumber } from '@/lib/format';


/** Avatar + Nexus name + "482 requests left this hour" · Discord · "N Users Today!". */
export function Footer() {
    const { t } = useI18n();
    // No number once the request is over means the counter is off or could not be reached: then nothing is shown.
    const { data: users, isFetching } = useCommandQuery('app.userCount');
    return (
        <footer className="relative z-20 grid h-[var(--footer-h)] shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-4 border-t-3 border-edge bg-[color-mix(in_oklab,var(--c-nav)_90%,transparent)] px-7 text-sm text-muted">
            <NexusIdentity />
            <div className="flex items-center gap-4">
                <Tooltip title={t('footer.discord')} content={t('tips.footer.discord')}>
                    <button
                        type="button"
                        onClick={() => void openExternal(PROJECT_LINKS.discord)}
                        aria-label={t('footer.discord')}
                        className="grid size-10 place-items-center rounded-md text-muted transition-colors duration-150 hover:text-heading"
                    >
                        <DiscordIcon className="size-[26px]" />
                    </button>
                </Tooltip>
            </div>
            <div className="truncate text-right">{typeof users === 'number' ? t('footer.usersToday', { count: users }) : isFetching ? t('footer.usersUnknown') : null}</div>
        </footer>
    );
}

function NexusIdentity() {
    const { t, locale } = useI18n();
    const nexus = useNexusState().data;
    const account = nexus?.account ?? null;
    const limits = nexus?.rateLimits ?? null;
    // Remembers which URL failed, so a new avatar (another account, a changed picture) is tried again.
    const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | null>(null);
    const avatarUrl = account?.avatarUrl ?? null;
    const avatar = avatarUrl && avatarUrl !== failedAvatarUrl ? nexusImageUrl(avatarUrl) : null;
    const fmt = (n: number | null | undefined) => (typeof n === 'number' ? formatNumber(n, locale) : t('common.noValue'));
    const requests = t('footer.requests', { hourly: fmt(limits?.hourlyRemaining), daily: fmt(limits?.dailyRemaining) });
    // The hourly allowance is the one that runs out; the daily figure is in the tooltip.
    const hourly = typeof limits?.hourlyRemaining === 'number' ? t('footer.requestsHourly', { count: limits.hourlyRemaining }) : t('footer.requestsUnknown');

    return (
        <Tooltip content={account ? `${requests}. ${t('tips.footer.nexus')}` : t('tips.footer.nexus')} side="top" align="start">
            <Link to="/settings/nexus" className="group flex max-w-full min-w-0 items-center gap-2.5 justify-self-start rounded-md py-1 pr-2">
                <span className="grid size-[38px] shrink-0 place-items-center overflow-hidden rounded-full border-3 border-acc-hi bg-pri text-[14px] font-extrabold text-on-pri">
                    {avatar ? (
                        <img src={avatar} alt="" referrerPolicy="no-referrer" className="size-full object-cover" onError={() => setFailedAvatarUrl(avatarUrl)} draggable={false} />
                    ) : (
                        (account?.name.trim()[0]?.toUpperCase() ?? '?')
                    )}
                </span>
                <span className="min-w-0">
                    <span className="block truncate font-bold text-heading group-hover:underline">{account?.name ?? t('footer.notConnected')}</span>
                    {account ? (
                        <>
                            <span className="block truncate tabular" aria-hidden>
                                {hourly}
                            </span>
                            <span className="sr-only">{requests}</span>
                        </>
                    ) : (
                        <span className="block truncate">{t('footer.connect')}</span>
                    )}
                </span>
            </Link>
        </Tooltip>
    );
}
