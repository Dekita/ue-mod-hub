import { Crown, Gem, UserRound } from 'lucide-react';
import type { NexusState } from '@shared/types';
import { Badge, ProgressBar } from '@/components/ui';
import { PlainText } from '@/components/safe';
import { safeImageUrl } from '@/lib/safe-url';
import { formatNumber } from '@/lib/format';
import { useI18n } from '@/i18n';

/** Account name, tier and rate-limit meters for a connected Nexus account. */
export function NexusAccount({ state }: { state: NexusState }) {
    const { t, locale } = useI18n();
    const account = state.account;
    if (!account) return null;
    const avatar = account.avatarUrl ? safeImageUrl(account.avatarUrl) : null;
    const limits = state.rateLimits;
    return (
        <div className="flex flex-col gap-4">
            <div className="flex items-center gap-3">
                <div className="flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary/20 text-primary-ink">
                    {avatar ? <img src={avatar} alt="" referrerPolicy="no-referrer" className="size-full object-cover" /> : <UserRound className="size-5" aria-hidden />}
                </div>
                <div className="min-w-0">
                    <PlainText as="div" text={account.name} className="truncate text-base font-semibold" />
                    <div className="mt-0.5 flex flex-wrap gap-1.5">
                        <Badge tone="success" dot>
                            {t('settings.nexus.connected')}
                        </Badge>
                        {account.isPremium ? (
                            <Badge tone="warning" icon={Crown}>
                                {t('settings.nexus.premium')}
                            </Badge>
                        ) : (
                            <Badge>{t('settings.nexus.free')}</Badge>
                        )}
                        {account.isSupporter && !account.isPremium ? (
                            <Badge tone="secondary" icon={Gem}>
                                {t('settings.nexus.supporter')}
                            </Badge>
                        ) : null}
                    </div>
                </div>
            </div>
            {!account.isPremium ? <p className="text-xs text-fg-muted">{t('settings.nexus.freeHint')}</p> : null}
            {limits ? (
                <div>
                    <div className="mb-2 text-xs font-medium text-fg-muted">{t('settings.nexus.rateLimits')}</div>
                    <div className="grid grid-cols-2 gap-4">
                        <Meter label={t('settings.nexus.hourly')} remaining={limits.hourlyRemaining} limit={limits.hourlyLimit} locale={locale} />
                        <Meter label={t('settings.nexus.daily')} remaining={limits.dailyRemaining} limit={limits.dailyLimit} locale={locale} />
                    </div>
                </div>
            ) : null}
        </div>
    );
}

function Meter({ label, remaining, limit, locale }: { label: string; remaining: number | null; limit: number | null; locale: string }) {
    const fraction = remaining !== null && limit ? remaining / limit : null;
    return (
        <div>
            <div className="mb-1 flex justify-between text-xs">
                <span className="text-fg-muted">{label}</span>
                <span className="font-medium tabular">
                    {remaining !== null ? formatNumber(remaining, locale) : '—'}
                    {limit ? <span className="text-fg-subtle"> / {formatNumber(limit, locale)}</span> : null}
                </span>
            </div>
            <ProgressBar value={fraction ?? 0} tone={fraction !== null && fraction < 0.1 ? 'danger' : fraction !== null && fraction < 0.3 ? 'warning' : 'success'} label={label} />
        </div>
    );
}
