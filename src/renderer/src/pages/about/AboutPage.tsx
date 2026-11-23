import { useId, useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { BlockButton, Button, Caret, Facts, Heading, Input, Panel, Rule, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui';
import { SafeMarkdown, openExternal } from '@/components/safe';
import { GameArt } from '@/components/game/GameArt';
import { Page } from '@/components/shell/Page';
import { useAppInfo, useCommandMutation, useCommandQuery, useGameCatalog, useUpdaterState } from '@/data';
import { cn } from '@/lib/cn';
import { formatPercent } from '@/lib/format';
import { getChangelog, getDocument } from '@/content';
import { useI18n } from '@/i18n';
import type { TFunction } from '@/i18n';
import type { GameDefinition, Platform } from '@shared/types';

const TABS = ['about', 'faq', 'changelog', 'privacy', 'terms'] as const;
type TabId = (typeof TABS)[number];

export const LINKS = {
    discord: 'https://discord.gg/WyTdramBkm',
    github: 'https://github.com/Dekita/ue-mod-hub',
    patreon: 'https://www.patreon.com/dekitarpg',
    website: 'https://dekitarpg.com',
} as const;

/**
 * Comfortable long-form styles on top of prose-umh (unlayered, hence the `!`): ruled version
 * headings for the changelog, a title-sized first heading for the policies, airy lists.
 */
const DOC_PROSE = cn(
    'max-w-[88ch]',
    '[&_h3]:mt-9! [&_h3]:mb-3! [&_h3]:border-t-3 [&_h3]:border-edge [&_h3]:pt-7 [&_h3]:text-[1.5rem]! [&_h3:first-child]:mt-0! [&_h3:first-child]:border-t-0 [&_h3:first-child]:pt-0',
    '[&_h4]:mt-8! [&_h4]:text-xl! [&_h4:first-child]:mt-0! [&_h4:first-child]:mb-3! [&_h4:first-child]:text-[1.75rem]! [&_h4:first-child]:font-black!',
    '[&_li]:my-2! [&_li]:pl-1 [&_ul]:pl-6!',
);

export function AboutPage() {
    const { t, locale } = useI18n();
    const navigate = useNavigate();
    const params = useParams();
    const tab: TabId = (TABS as readonly string[]).includes(params.tab ?? '') ? (params.tab as TabId) : 'about';
    const changelog = useMemo(() => getChangelog(), []);

    return (
        <Page>
            <Tabs value={tab} onValueChange={(v) => navigate(`/about/${v}`, { replace: true })} className="gap-5">
                <TabsList aria-label={t('about.tabsLabel')}>
                    {TABS.map((id) => (
                        <TabsTrigger key={id} value={id}>
                            {t(`about.tabs.${id}`)}
                        </TabsTrigger>
                    ))}
                </TabsList>
                <TabsContent value="about">
                    <AboutTab />
                </TabsContent>
                <TabsContent value="faq">
                    <FaqTab />
                </TabsContent>
                <TabsContent value="changelog">
                    <Panel className="px-6 py-7 sm:px-10">
                        <SafeMarkdown source={changelog} className={DOC_PROSE} />
                    </Panel>
                </TabsContent>
                <TabsContent value="privacy">
                    <Panel className="px-6 py-7 sm:px-10">
                        <SafeMarkdown source={getDocument('privacy', locale)} className={DOC_PROSE} />
                    </Panel>
                </TabsContent>
                <TabsContent value="terms">
                    <Panel className="px-6 py-7 sm:px-10">
                        <SafeMarkdown source={getDocument('terms', locale)} className={DOC_PROSE} />
                    </Panel>
                </TabsContent>
            </Tabs>
        </Page>
    );
}

/** "Steam · Xbox / Game Pass · Dedicated server" from a game's variants. */
function supportLine(game: Pick<GameDefinition, 'variants'>, t: TFunction): string {
    const platforms = new Set<Platform>();
    for (const variant of Object.values(game.variants)) for (const platform of Object.keys(variant?.platforms ?? {}) as Platform[]) platforms.add(platform);
    const parts = (['steam', 'epic', 'xbox'] as const).filter((p) => platforms.has(p)).map((p) => t(`platforms.${p}`));
    if (game.variants.server) parts.push(t('variants.server'));
    if (game.variants.demo) parts.push(t('variants.demo'));
    return parts.join(' · ');
}

function AboutTab() {
    const { t, locale } = useI18n();
    const info = useAppInfo().data;
    const users = useCommandQuery('app.userCount').data;
    const catalog = (useGameCatalog().data ?? []).filter((g) => !g.hidden && !g.custom).sort((a, b) => a.name.localeCompare(b.name));
    const updater = useUpdaterState().data;
    const check = useCommandMutation('updater.check');

    const phase = updater?.phase;
    const updateLine = !updater
        ? null
        : phase === 'checking'
          ? t('updater.checking')
          : phase === 'upToDate'
            ? t('updater.upToDate')
            : phase === 'available'
              ? t('updater.available', { version: updater.availableVersion ?? '' })
              : phase === 'downloading'
                ? t('updater.downloading', { percent: formatPercent(updater.progress ?? 0, locale) })
                : phase === 'ready'
                  ? t('updater.ready', { version: updater.availableVersion ?? '' })
                  : phase === 'error'
                    ? t('updater.error', { error: updater.error ?? t('common.unknown') })
                    : phase === 'disabled'
                      ? t('updater.disabled')
                      : t('updater.idle');

    return (
        <Panel className="flex flex-col gap-6 px-6 py-7 sm:px-9">
            <div className="flex items-start gap-5">
                <img src="logo.webp" alt="" className="hidden size-[84px] shrink-0 sm:block" draggable={false} />
                <div className="min-w-0 flex-1">
                    <Heading className="umh-brand text-[clamp(1.375rem,3.2vw,2.125rem)] tracking-[-0.02em] uppercase">{t('app.name')}</Heading>
                    <Facts
                        className="mt-1.5"
                        parts={[
                            info ? { em: t('app.version', { version: info.version }) } : null,
                            t('about.madeBy', { developer: t('app.developer') }),
                            typeof users === 'number' ? t('about.users', { count: users }) : null,
                        ]}
                    />
                    <p className="mt-4 text-lg font-bold text-heading">{t('about.tldr')}</p>
                    <p className="mt-2 max-w-[78ch] leading-relaxed text-text">{t('about.intro')}</p>
                    <p className="mt-2 max-w-[78ch] leading-relaxed text-text">
                        {t('about.feedback')}{' '}
                        <Button variant="link" onClick={() => void openExternal(LINKS.github)} title={`${t('common.opensInBrowser')}: ${LINKS.github}`}>
                            {t('about.links.github')}
                        </Button>
                    </p>
                </div>
            </div>

            <div className="grid gap-[22px] sm:grid-cols-2">
                <BlockButton
                    variant="accent"
                    title={t('about.discordTitle')}
                    subtitle={t('about.discordSub')}
                    onClick={() => void openExternal(LINKS.discord)}
                    aria-description={`${t('common.opensInBrowser')}: ${LINKS.discord}`}
                />
                <BlockButton
                    title={t('about.patreonTitle')}
                    subtitle={t('about.patreonSub')}
                    onClick={() => void openExternal(LINKS.patreon)}
                    aria-description={`${t('common.opensInBrowser')}: ${LINKS.patreon}`}
                />
            </div>

            <Rule />

            <section aria-labelledby="about-games" className="flex flex-col gap-4">
                <Heading level={2} id="about-games">
                    {t('about.supportedGames')}
                </Heading>
                <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,196px),1fr))] gap-[18px]">
                    {catalog.map((g) => (
                        <li key={g.key} className="umh-card flex min-w-0 flex-col overflow-hidden">
                            <div className="mx-1.5 mt-1.5 aspect-video overflow-hidden rounded-md border-3 border-edge2">
                                <GameArt gameKey={g.key} name={g.name} className="size-full" />
                            </div>
                            <div className="flex min-w-0 flex-1 flex-col gap-0.5 px-3 pt-2 pb-2.5">
                                <span className="line-clamp-2 text-sm leading-snug font-bold text-heading" title={g.name}>
                                    {g.name}
                                </span>
                                <span className="mt-auto truncate text-xs text-muted" title={supportLine(g, t)}>
                                    {supportLine(g, t)}
                                </span>
                            </div>
                        </li>
                    ))}
                </ul>
                <p className="text-sm text-muted">{t('about.moreSoon')}</p>
            </section>

            <Rule />

            <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
                <div className="min-w-0 flex-1">
                    <div className="text-lg font-extrabold text-heading">{info ? t('about.running', { version: info.version }) : t('common.loading')}</div>
                    {updateLine ? (
                        <p className="text-sm text-muted" role="status">
                            {updateLine}
                        </p>
                    ) : null}
                </div>
                <BlockButton
                    size="sm"
                    title={t('about.checkTitle')}
                    subtitle={t('about.checkSub')}
                    className="min-w-[220px]"
                    loading={check.isPending || phase === 'checking'}
                    disabled={phase === 'disabled' || phase === 'downloading'}
                    onClick={() => check.mutate()}
                />
            </div>

            <p className="text-xs text-muted">{t('about.notice')}</p>
        </Panel>
    );
}

const FAQ_IDS = ['what', 'setup', 'gamePath', 'apiKey', 'install', 'servers', 'listServer', 'wrongInstall', 'downloads', 'update', 'bug', 'uninstall'] as const;

function FaqTab() {
    const { t } = useI18n();
    const base = useId();
    const [query, setQuery] = useState('');
    const [open, setOpen] = useState<string | null>(FAQ_IDS[0]);
    const q = query.trim().toLowerCase();
    const items = FAQ_IDS.map((id) => ({ id, q: t(`faq.${id}.q`), a: t(`faq.${id}.a`) })).filter((item) => !q || item.q.toLowerCase().includes(q) || item.a.toLowerCase().includes(q));
    return (
        <div className="flex flex-col gap-5">
            <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
                <div className="min-w-0 flex-1">
                    <Heading level={2}>{t('about.faqHead')}</Heading>
                    <p className="mt-0.5 text-muted">{t('about.faqDesc')}</p>
                </div>
                <Input
                    icon={Search}
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={t('common.search')}
                    aria-label={t('common.search')}
                    containerClassName="w-72 max-w-full"
                />
            </div>
            {items.length === 0 ? <p className="umh-inset px-5 py-6 text-center text-muted">{t('about.faqNone')}</p> : null}
            <div className="flex flex-col gap-3">
                {items.map((item) => {
                    const expanded = open === item.id || !!q;
                    const panelId = `${base}-${item.id}`;
                    return (
                        <div key={item.id}>
                            <h3>
                                <button
                                    type="button"
                                    aria-expanded={expanded}
                                    aria-controls={panelId}
                                    onClick={() => setOpen(open === item.id ? null : item.id)}
                                    className={cn(
                                        'flex w-full items-center gap-4 border-3 border-edge px-5 py-3.5 text-left text-[1rem] font-extrabold transition-[background-color,filter] duration-150',
                                        'shadow-[inset_0_1px_0_rgb(255_255_255/var(--hi-a))] hover:brightness-110 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-acc-text',
                                        expanded ? 'rounded-t-lg bg-pri text-on-pri' : 'rounded-lg bg-card text-heading',
                                    )}
                                >
                                    <span className="flex-1">{item.q}</span>
                                    <Caret open={expanded} className="opacity-80" />
                                </button>
                            </h3>
                            {expanded ? (
                                <div id={panelId} className="rounded-b-lg border-3 border-t-0 border-edge bg-panel px-5 py-4">
                                    <p className="selectable max-w-[80ch] leading-relaxed text-text">{item.a}</p>
                                </div>
                            ) : null}
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
