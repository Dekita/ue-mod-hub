import { Gamepad2, HardDrive, Info, KeyRound, Palette, RefreshCw, Wrench } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui';
import { Page, PageHeader } from '@/components/shell/Page';
import { useT } from '@/i18n';
import { AdvancedSection, AppSection, StorageSection, UpdatesSection } from './GeneralSections';
import { AppearanceSection } from './AppearanceSection';
import { GamesSection } from './GamesSection';
import { NexusSection } from './NexusSection';

const TABS = [
    { id: 'games', icon: Gamepad2 },
    { id: 'nexus', icon: KeyRound },
    { id: 'appearance', icon: Palette },
    { id: 'app', icon: Info },
    { id: 'updates', icon: RefreshCw },
    { id: 'storage', icon: HardDrive },
    { id: 'advanced', icon: Wrench },
] as const;
type TabId = (typeof TABS)[number]['id'];

function isTab(value: string | undefined): value is TabId {
    return TABS.some((tab) => tab.id === value);
}

/** Settings with one tab per area; the tab is part of the URL (#/settings/nexus). */
export function SettingsPage() {
    const t = useT();
    const navigate = useNavigate();
    const params = useParams();
    const tab: TabId = isTab(params.tab) ? params.tab : 'games';

    return (
        <Page>
            <Tabs value={tab} onValueChange={(value) => navigate(`/settings/${value}`, { replace: true })}>
                <PageHeader title={t('settings.title')} description={t('settings.description')}>
                    <TabsList>
                        {TABS.map(({ id, icon }) => (
                            <TabsTrigger key={id} value={id} icon={icon}>
                                {t(`settings.tabs.${id}`)}
                            </TabsTrigger>
                        ))}
                    </TabsList>
                </PageHeader>
                <TabsContent value="games">
                    <GamesSection />
                </TabsContent>
                <TabsContent value="nexus">
                    <NexusSection />
                </TabsContent>
                <TabsContent value="appearance">
                    <AppearanceSection />
                </TabsContent>
                <TabsContent value="app">
                    <AppSection />
                </TabsContent>
                <TabsContent value="updates">
                    <UpdatesSection />
                </TabsContent>
                <TabsContent value="storage">
                    <StorageSection />
                </TabsContent>
                <TabsContent value="advanced">
                    <AdvancedSection />
                </TabsContent>
            </Tabs>
        </Page>
    );
}
