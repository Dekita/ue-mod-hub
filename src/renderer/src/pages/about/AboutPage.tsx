import { useMemo, useState } from 'react';
import { BookOpen, ChevronDown, Code2, Heart, Info, MessageCircle, ScrollText, Search, Shield, Users } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button, Card, CardBody, Input, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui';
import type { IconComponent } from '@/components/ui';
import { SafeMarkdown, openExternal } from '@/components/safe';
import { GameArt } from '@/components/game/GameArt';
import { Page, PageHeader } from '@/components/shell/Page';
import { useAppInfo, useCommandQuery, useGameCatalog } from '@/data';
import { cn } from '@/lib/cn';
import { getChangelog, getDocument } from '@/content';
import { useI18n } from '@/i18n';

const TABS = [
    { id: 'about', icon: Info },
    { id: 'faq', icon: BookOpen },
    { id: 'changelog', icon: ScrollText },
    { id: 'privacy', icon: Shield },
    { id: 'terms', icon: ScrollText },
] as const;
type TabId = (typeof TABS)[number]['id'];

export const LINKS = {
    discord: 'https://discord.gg/WyTdramBkm',
    github: 'https://github.com/Dekita/ue-mod-hub',
    patreon: 'https://www.patreon.com/dekitarpg',
    website: 'https://dekitarpg.com',
} as const;

export function AboutPage() {
    const { t, locale } = useI18n();
    const navigate = useNavigate();
    const params = useParams();
    const tab: TabId = TABS.some((x) => x.id === params.tab) ? (params.tab as TabId) : 'about';
    const changelog = useMemo(() => getChangelog(), []);

    return (
        <Page>
            <Tabs value={tab} onValueChange={(v) => navigate(`/about/${v}`, { replace: true })}>
                <PageHeader title={t('about.title')} description={t('about.description')}>
                    <TabsList>
                        {TABS.map(({ id, icon }) => (
                            <TabsTrigger key={id} value={id} icon={icon}>
                                {t(`about.tabs.${id}`)}
                            </TabsTrigger>
                        ))}
                    </TabsList>
                </PageHeader>
                <TabsContent value="about">
                    <AboutTab />
                </TabsContent>
                <TabsContent value="faq">
                    <FaqTab />
                </TabsContent>
                <TabsContent value="changelog">
                    <Card>
                        <CardBody className="pt-4">
                            <SafeMarkdown source={changelog} />
                        </CardBody>
                    </Card>
                </TabsContent>
                <TabsContent value="privacy">
                    <Card>
                        <CardBody className="pt-4">
                            <SafeMarkdown source={getDocument('privacy', locale)} />
                        </CardBody>
                    </Card>
                </TabsContent>
                <TabsContent value="terms">
                    <Card>
                        <CardBody className="pt-4">
                            <SafeMarkdown source={getDocument('terms', locale)} />
                        </CardBody>
                    </Card>
                </TabsContent>
            </Tabs>
        </Page>
    );
}

function LinkButton({ href, icon, children, primary }: { href: string; icon: IconComponent; children: string; primary?: boolean }) {
    const { t } = useI18n();
    return (
        <Button variant={primary ? 'primary' : 'secondary'} icon={icon} onClick={() => void openExternal(href)} title={`${t('common.opensInBrowser')}: ${href}`}>
            {children}
        </Button>
    );
}

function AboutTab() {
    const { t } = useI18n();
    const info = useAppInfo().data;
    const users = useCommandQuery('app.userCount').data;
    const catalog = (useGameCatalog().data ?? []).filter((g) => !g.hidden && !g.custom);
    return (
        <div className="flex flex-col gap-4">
            <Card className="overflow-hidden">
                <div className="flex gap-5 p-5">
                    <img src="logo.webp" alt="" className="size-20 shrink-0" />
                    <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-baseline gap-x-3">
                            <h2 className="text-2xl font-semibold tracking-tight">{t('app.name')}</h2>
                            {info ? <span className="text-sm text-fg-muted tabular">{t('app.version', { version: info.version })}</span> : null}
                        </div>
                        <p className="mt-0.5 text-xs text-fg-subtle">{t('about.madeBy', { developer: t('app.developer') })}</p>
                        <p className="mt-3 text-sm leading-relaxed text-fg-muted">{t('about.intro')}</p>
                        {typeof users === 'number' ? (
                            <p className="mt-3 flex items-center gap-2 text-sm">
                                <Users className="size-4 text-primary-ink" aria-hidden />
                                {t('about.users', { count: users })}
                            </p>
                        ) : null}
                        <div className="mt-4 flex flex-wrap gap-2">
                            <LinkButton href={LINKS.discord} icon={MessageCircle} primary>
                                {t('about.links.discord')}
                            </LinkButton>
                            <LinkButton href={LINKS.github} icon={Code2}>
                                {t('about.links.github')}
                            </LinkButton>
                            <LinkButton href={LINKS.patreon} icon={Heart}>
                                {t('about.links.patreon')}
                            </LinkButton>
                        </div>
                    </div>
                </div>
            </Card>

            <div className="grid gap-4 lg:grid-cols-[1fr_1.3fr]">
                <Card>
                    <CardBody className="pt-4">
                        <h3 className="mb-3 text-base font-semibold">{t('about.features')}</h3>
                        <ul className="flex flex-col gap-2 text-sm">
                            {(['feature1', 'feature2', 'feature3', 'feature4', 'feature5'] as const).map((key) => (
                                <li key={key} className="flex gap-2.5">
                                    <span className="mt-[7px] size-1.5 shrink-0 rounded-full bg-primary-ink" aria-hidden />
                                    {t(`about.${key}`)}
                                </li>
                            ))}
                        </ul>
                    </CardBody>
                </Card>
                <Card>
                    <CardBody className="pt-4">
                        <h3 className="mb-3 text-base font-semibold">{t('about.supportedGames')}</h3>
                        <ul className="grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-2">
                            {catalog.map((g) => (
                                <li key={g.key} className="overflow-hidden rounded-md border border-line bg-surface-2">
                                    <GameArt gameKey={g.key} name={g.name} className="aspect-video w-full" />
                                    <div className="truncate px-2 py-1 text-2xs font-medium" title={g.name}>
                                        {g.name}
                                    </div>
                                </li>
                            ))}
                        </ul>
                    </CardBody>
                </Card>
            </div>
            <p className="text-xs text-fg-subtle">{t('about.notice')}</p>
        </div>
    );
}

const FAQ_IDS = ['what', 'setup', 'gamePath', 'apiKey', 'install', 'servers', 'listServer', 'wrongInstall', 'downloads', 'update', 'bug', 'uninstall'] as const;

function FaqTab() {
    const { t } = useI18n();
    const [query, setQuery] = useState('');
    const [open, setOpen] = useState<string | null>(FAQ_IDS[0]);
    const q = query.trim().toLowerCase();
    const items = FAQ_IDS.map((id) => ({ id, q: t(`faq.${id}.q`), a: t(`faq.${id}.a`) })).filter((item) => !q || item.q.toLowerCase().includes(q) || item.a.toLowerCase().includes(q));
    return (
        <div className="flex flex-col gap-3">
            <Input icon={Search} value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('common.search')} aria-label={t('common.search')} containerClassName="max-w-sm" />
            <div className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface-1">
                {items.map((item) => {
                    const expanded = open === item.id || !!q;
                    return (
                        <div key={item.id}>
                            <h3>
                                <button
                                    type="button"
                                    aria-expanded={expanded}
                                    aria-controls={`faq-${item.id}`}
                                    onClick={() => setOpen(open === item.id ? null : item.id)}
                                    className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm font-medium hover:bg-surface-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus"
                                >
                                    <span className="flex-1">{item.q}</span>
                                    <ChevronDown className={cn('size-4 shrink-0 text-fg-subtle transition-transform', expanded && 'rotate-180')} aria-hidden />
                                </button>
                            </h3>
                            {expanded ? (
                                <p id={`faq-${item.id}`} className="selectable px-4 pb-4 text-sm leading-relaxed text-fg-muted">
                                    {item.a}
                                </p>
                            ) : null}
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
