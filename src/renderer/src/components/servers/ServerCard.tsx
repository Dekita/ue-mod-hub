import { useId } from 'react';
import type { ReactNode } from 'react';
import type { ServerEntry } from '@shared/types';
import { BlockLink } from '@/components/ui';
import { PlainText } from '@/components/safe';
import { cn } from '@/lib/cn';
import { useI18n } from '@/i18n';
import type { TFunction } from '@/i18n';
import { isFull } from './server-filter';
import { ServerArt } from './ServerArt';

export function serverPath(serverId: string): string {
    return `/servers/${encodeURIComponent(serverId)}`;
}

/** What the card's join block says will happen: title, subtitle and whether it is the accent block. */
export function joinBlockCopy(server: ServerEntry, t: TFunction): { title: string; subtitle: string; accent: boolean } {
    if (isFull(server)) return { title: t('servers.card.fullTitle'), subtitle: t('servers.card.fullSub'), accent: false };
    if (server.hasPassword && !server.hasSavedPassword) return { title: t('servers.card.join'), subtitle: t('servers.card.needsPassword'), accent: false };
    if (server.requiredModCount > 0) return { title: t('servers.card.join'), subtitle: t('servers.card.installsMods', { count: server.requiredModCount }), accent: true };
    if (server.hasPassword) return { title: t('servers.card.join'), subtitle: t('servers.card.passwordSaved'), accent: true };
    if (server.optionalModCount > 0) return { title: t('servers.card.join'), subtitle: t('servers.card.optionalMods', { count: server.optionalModCount }), accent: true };
    return { title: t('servers.card.join'), subtitle: t('servers.card.jumpIn'), accent: true };
}

/** One server in the browser grid: framed art, name, blurb, a meta line and the join block (opens the details, /servers/<id>). */
export function ServerCard({ server }: { server: ServerEntry }) {
    const { t, locale } = useI18n();
    const nameId = useId();
    const full = isFull(server);
    const nf = new Intl.NumberFormat(locale);
    const players = server.players === null ? null : server.maxPlayers ? `${nf.format(server.players)} / ${nf.format(server.maxPlayers)}` : nf.format(server.players);
    const block = joinBlockCopy(server, t);

    const meta: ReactNode[] = [
        <span key="players">
            <span className={cn('font-bold tabular', full ? 'text-acc-text' : 'text-heading')}>{players ?? t('common.unknown')}</span>{' '}
            {t('servers.card.players', { count: server.players ?? 0 })}
        </span>,
    ];
    if (server.gameVersion) meta.push(<PlainText key="version" text={server.gameVersion} className="tabular" />);
    if (full) meta.push(<span key="full">{t('servers.card.full')}</span>);
    else if (server.requiredModCount || server.optionalModCount)
        meta.push(<span key="mods">{t('servers.card.mods', { count: server.requiredModCount, optional: server.optionalModCount })}</span>);
    else meta.push(<span key="mods">{t('servers.card.vanilla')}</span>);
    if (server.hasPassword) meta.push(<span key="pw">{server.hasSavedPassword ? t('servers.card.saved') : t('servers.card.locked')}</span>);

    return (
        <article aria-labelledby={nameId} className="umh-card flex h-full flex-col overflow-hidden">
            <div className="umh-frame mx-1.5 mt-1.5 h-[118px] shadow-none">
                <ServerArt server={server} className="size-full" />
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-px px-3 pt-2.5 pb-2.5">
                <h3 id={nameId} className="text-[1.0625rem] leading-tight font-extrabold text-name">
                    <PlainText text={server.name} lines={1} />
                </h3>
                <PlainText as="p" text={server.description} lines={2} className="mt-1 min-h-[2lh] text-[0.9375rem] leading-[1.35] text-heading" />
                <p className="mt-auto pt-1.5 text-xs text-muted">
                    {meta.map((part, i) => (
                        <span key={i}>
                            {i > 0 ? ' · ' : null}
                            {part}
                        </span>
                    ))}
                </p>
            </div>
            <div className="px-2 pb-3">
                <BlockLink
                    to={serverPath(server.id)}
                    size="sm"
                    variant={block.accent ? 'accent' : 'default'}
                    title={block.title}
                    subtitle={block.subtitle}
                    aria-describedby={nameId}
                    className="w-full"
                />
            </div>
        </article>
    );
}
