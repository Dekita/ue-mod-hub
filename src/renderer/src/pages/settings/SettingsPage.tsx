/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/settings/SettingsPage.tsx
* 
* Renders the Settings page with its tabs and maps older deep links onto the tabs that now hold them.
* 
*/
import { useNavigate, useParams } from 'react-router-dom';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui';
import { Page } from '@/components/shell/Page';
import { useI18n } from '@/i18n';
import { AdvancedSection, GameConfigsSection, IntegrationsSection, StartupSection, StorageSection, UpdatesSection } from './GeneralSections';
import { AppearanceSection } from './AppearanceSection';
import { GamesSection } from './GamesSection';
import { NexusSection } from './NexusSection';

const TABS = ['games', 'appearance', 'app'] as const;
type TabId = (typeof TABS)[number];

/** Older deep links (/settings/nexus, /updates, /advanced, /storage) land on the tab that now holds them. */
const ALIASES: Readonly<Record<string, TabId>> = { nexus: 'app', updates: 'app', advanced: 'app', storage: 'app' };

function toTab(value: string | undefined): TabId {
    if (!value) return 'games';
    if ((TABS as readonly string[]).includes(value)) return value as TabId;
    return ALIASES[value] ?? 'games';
}

/** Settings: a segmented strip of sections (part of the URL, /settings/app) over chunky panels. */
export function SettingsPage() {
    const { t } = useI18n();
    const navigate = useNavigate();
    const params = useParams();
    const tab = toTab(params.tab);

    return (
        <Page>
            <h1 className="sr-only">{t('settings.title')}</h1>
            <Tabs value={tab} onValueChange={(value) => void navigate(`/settings/${value}`, { replace: true })} className="gap-[18px]">
                <TabsList aria-label={t('settings.sectionsLabel')}>
                    {TABS.map((id) => (
                        <TabsTrigger key={id} value={id}>
                            {t(`settings.tabs.${id}`)}
                        </TabsTrigger>
                    ))}
                </TabsList>
                <TabsContent value="games">
                    <div className="flex flex-col gap-[22px]">
                        <GamesSection />
                        <GameConfigsSection />
                    </div>
                </TabsContent>
                <TabsContent value="appearance">
                    <AppearanceSection />
                </TabsContent>
                <TabsContent value="app">
                    <div className="flex flex-col gap-[22px]">
                        <NexusSection />
                        <UpdatesSection />
                        <StorageSection />
                        <IntegrationsSection />
                        <StartupSection />
                        <AdvancedSection />
                    </div>
                </TabsContent>
            </Tabs>
        </Page>
    );
}
