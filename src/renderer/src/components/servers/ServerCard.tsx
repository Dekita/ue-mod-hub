import { Lock, MessageCircle, Package, Users } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { ServerEntry } from '@shared/types';
import type { ReactNode } from 'react';
import { PlainText } from '@/components/safe';
import { cn } from '@/lib/cn';
import { useI18n } from '@/i18n';
import { isFull } from './server-filter';
import { ServerArt } from './ServerArt';

export function serverPath(serverId: string): string {
    return `/servers/${encodeURIComponent(serverId)}`;
}

/** Chip over artwork: fixed dark glass so it reads on any image in any theme. */
function OverlayChip({ children }: { children: ReactNode }) {
    return (
        <span className="inline-flex h-5 items-center gap-1 rounded-full border border-white/20 bg-black/65 px-2 text-2xs font-medium whitespace-nowrap text-white backdrop-blur-sm">
            {children}
        </span>
    );
}

/** One server in the browser grid; opens the details dialog (deep link /servers/<id>). */
export function ServerCard({ server }: { server: ServerEntry }) {
    const { t, locale } = useI18n();
    const full = isFull(server);
    const nf = new Intl.NumberFormat(locale);
    const players = server.players === null ? null : server.maxPlayers ? `${nf.format(server.players)} / ${nf.format(server.maxPlayers)}` : nf.format(server.players);

    return (
        <Link
            to={serverPath(server.id)}
            className={cn(
                'group flex h-full flex-col overflow-hidden rounded-xl border border-line bg-surface-1 transition-colors',
                'hover:border-line-strong hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
            )}
        >
            <div className="relative">
                <ServerArt server={server} className="aspect-[16/7] w-full" />
                <div className="absolute top-2 right-2 flex gap-1">
                    {server.hasPassword ? (
                        <OverlayChip>
                            <Lock className="size-3" aria-hidden />
                            {t('servers.card.locked')}
                        </OverlayChip>
                    ) : null}
                    {full ? (
                        <OverlayChip>
                            <span className="size-1.5 rounded-full bg-warning" aria-hidden />
                            {t('servers.card.full')}
                        </OverlayChip>
                    ) : null}
                </div>
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-1.5 p-3">
                <PlainText as="p" text={server.name} lines={1} className="text-sm font-semibold text-fg" />
                <PlainText as="p" text={server.description} lines={2} className="min-h-[2lh] text-xs text-fg-muted" />
                <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-2xs text-fg-muted">
                    <span className={cn('inline-flex items-center gap-1 tabular', full && 'text-warning-ink')} title={t('servers.facts.players')}>
                        <Users className="size-3.5" aria-hidden />
                        <span className="sr-only">{t('servers.facts.players')}: </span>
                        {players ?? t('common.unknown')}
                    </span>
                    {server.gameVersion ? <PlainText text={server.gameVersion} className="tabular" /> : null}
                    {server.requiredModCount || server.optionalModCount ? (
                        <span className="inline-flex items-center gap-1">
                            <Package className="size-3.5" aria-hidden />
                            {t('servers.card.mods', { count: server.requiredModCount, optional: server.optionalModCount })}
                        </span>
                    ) : (
                        <span>{t('servers.card.vanilla')}</span>
                    )}
                    {server.discordInvite ? (
                        <span className="ml-auto inline-flex items-center gap-1" title={t('servers.card.hasDiscord')}>
                            <MessageCircle className="size-3.5" aria-hidden />
                            <span className="sr-only">{t('servers.card.hasDiscord')}</span>
                        </span>
                    ) : null}
                </div>
            </div>
        </Link>
    );
}
