import { useNavigate, useParams } from 'react-router-dom';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui';
import { Page } from '@/components/shell/Page';
import { useT } from '@/i18n';
import { GameSelectBar } from '@/components/game/GameSelectBar';
import { AdvancedSection, AppSection, GameConfigsSection, QuickOptions, StorageSection, UpdatesSection } from './GeneralSections';
import { AppearanceSection } from './AppearanceSection';
import { GamesSection } from './GamesSection';
import { NexusSection } from './NexusSection';

const TABS = ['games', 'appearance', 'app', 'storage'] as const;
type TabId = (typeof TABS)[number];

/** Older deep links (#/settings/nexus, /updates, /advanced) land on the tab that now holds them. */
const ALIASES: Readonly<Record<string, TabId>> = { nexus: 'games', updates: 'app', advanced: 'app' };

function toTab(value: string | undefined): TabId {
    if (!value) return 'games';
    if ((TABS as readonly string[]).includes(value)) return value as TabId;
    return ALIASES[value] ?? 'games';
}

/** Settings: a segmented strip of sections (part of the URL, #/settings/app) over chunky panels. */
export function SettingsPage() {
    const t = useT();
    const navigate = useNavigate();
    const params = useParams();
    const tab = toTab(params.tab);

    return (
        <Page className="gap-[18px] pt-[26px]">
            <h1 className="sr-only">{t('settings.title')}</h1>
            <Tabs value={tab} onValueChange={(value) => navigate(`/settings/${value}`, { replace: true })} className="gap-[18px]">
                <TabsList aria-label={t('settings.sectionsLabel')}>
                    {TABS.map((id) => (
                        <TabsTrigger key={id} value={id}>
                            {t(`settings.tabs.${id}`)}
                        </TabsTrigger>
                    ))}
                </TabsList>
                <TabsContent value="games">
                    <div className="flex flex-col gap-[22px]">
                        <GameSelectBar />
                        <GamesSection />
                        <div className="grid items-start gap-[22px] min-[768px]:grid-cols-2 min-[1240px]:grid-cols-3">
                            <NexusSection />
                            <QuickOptions />
                            <div className="min-[768px]:col-span-2 min-[1240px]:col-span-1">
                                <GameConfigsSection />
                            </div>
                        </div>
                    </div>
                </TabsContent>
                <TabsContent value="appearance">
                    <AppearanceSection />
                </TabsContent>
                <TabsContent value="app">
                    <div className="grid items-start gap-[22px] lg:grid-cols-2">
                        <div className="flex flex-col gap-[22px]">
                            <AppSection />
                        </div>
                        <div className="flex flex-col gap-[22px]">
                            <UpdatesSection />
                            <AdvancedSection />
                        </div>
                    </div>
                </TabsContent>
                <TabsContent value="storage">
                    <StorageSection />
                </TabsContent>
            </Tabs>
        </Page>
    );
}
