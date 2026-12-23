/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/nexus/NexusAccount.tsx
* 
* Shows the connected Nexus account name, tier and rate-limit meters.
* 
*/
import type { NexusState } from '@shared/types';
import { Badge, ProgressBar, UserIcon } from '@/components/ui';
import { PlainText } from '@/components/safe';
import { nexusImageUrl } from '@/lib/safe-url';
import { formatNumber } from '@/lib/format';
import { useI18n } from '@/i18n';

/** Account name, tier and rate-limit meters for a connected Nexus account. */
export function NexusAccount({ state }: { state: NexusState }) {
    const { t, locale } = useI18n();
    const account = state.account;
    if (!account) return null;
    const avatar = account.avatarUrl ? nexusImageUrl(account.avatarUrl) : null;
    const limits = state.rateLimits;
    return (
        <div className="flex flex-col gap-4">
            <div className="flex items-center gap-3">
                <div className="flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-full bg-pri/20 text-acc-text">
                    {avatar ? <img src={avatar} alt="" referrerPolicy="no-referrer" className="size-full object-cover" /> : <UserIcon className="size-5" aria-hidden />}
                </div>
                <div className="min-w-0">
                    <PlainText as="div" text={account.name} className="truncate text-base font-semibold" />
                    <div className="mt-0.5 flex flex-wrap gap-1.5">
                        <Badge tone="success">
                            {t('settings.nexus.connected')}
                        </Badge>
                        {account.isPremium ? (
                            <Badge tone="warning">
                                {t('settings.nexus.premium')}
                            </Badge>
                        ) : (
                            <Badge>{t('settings.nexus.free')}</Badge>
                        )}
                        {account.isSupporter && !account.isPremium ? (
                            <Badge tone="secondary">
                                {t('settings.nexus.supporter')}
                            </Badge>
                        ) : null}
                    </div>
                </div>
            </div>
            {!account.isPremium ? <p className="text-xs text-muted">{t('settings.nexus.freeHint')}</p> : null}
            {limits ? (
                <div>
                    <div className="mb-2 text-xs font-medium text-muted">{t('settings.nexus.rateLimits')}</div>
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
    const { t } = useI18n();
    const fraction = remaining !== null && limit ? remaining / limit : null;
    return (
        <div>
            <div className="mb-1 flex justify-between text-xs">
                <span className="text-muted">{label}</span>
                <span className="font-medium tabular">
                    {remaining !== null ? formatNumber(remaining, locale) : t('common.noValue')}
                    {limit ? <span className="text-muted"> / {formatNumber(limit, locale)}</span> : null}
                </span>
            </div>
            <ProgressBar value={fraction ?? 0} tone={fraction !== null && fraction < 0.1 ? 'danger' : fraction !== null && fraction < 0.3 ? 'warning' : 'success'} label={label} />
        </div>
    );
}
