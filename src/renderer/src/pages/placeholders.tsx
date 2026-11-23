/**
 * Placeholder screens for Play, Mods and Servers. The next UI pass replaces these files.
 * They already show the page pattern: <Page> + <PageHeader> + content.
 */
import { Construction, Gamepad2, Plus } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button, EmptyState } from '@/components/ui';
import { GameArt } from '@/components/game/GameArt';
import { Page, PageHeader } from '@/components/shell/Page';
import { useActiveGame } from '@/data';
import { useT } from '@/i18n';
import type { MessageKey } from '@/i18n';

function Placeholder({ title, description }: { title: MessageKey; description: MessageKey }) {
    const t = useT();
    const { game, isLoading } = useActiveGame();
    return (
        <Page>
            <PageHeader
                title={t(title)}
                description={game ? `${game.name} · ${t(description)}` : t(description)}
                icon={game ? <GameArt gameKey={game.gameKey} name={game.name} className="h-11 w-20 rounded-md border border-line" /> : undefined}
            />
            {!game && !isLoading ? (
                <EmptyState
                    icon={Gamepad2}
                    title={t('pages.noGame')}
                    description={t('pages.noGameHint')}
                    action={
                        <Button asChild variant="primary">
                            <Link to="/settings/games">
                                <Plus className="size-4" aria-hidden />
                                {t('pages.addGame')}
                            </Link>
                        </Button>
                    }
                />
            ) : (
                <EmptyState icon={Construction} title={t('pages.underConstruction')} description={t('pages.underConstructionHint')} />
            )}
        </Page>
    );
}

export function PlayPage() {
    return <Placeholder title="pages.play.title" description="pages.play.description" />;
}

export function ModsPage() {
    return <Placeholder title="pages.mods.title" description="pages.mods.description" />;
}

export function ServersPage() {
    return <Placeholder title="pages.servers.title" description="pages.servers.description" />;
}
