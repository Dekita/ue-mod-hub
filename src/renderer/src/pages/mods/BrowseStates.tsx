/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/mods/BrowseStates.tsx
*
* What the Browse tabs show in place of mods: connect Nexus Mods, a Nexus error, or a game with no
* Nexus Mods page.
*
*/
import { BlockButton, BlockLink, EmptyState, ErrorState, Panel } from '@/components/ui';
import type { InstallContext } from '@/components/mods/install-context';
import { isApiError } from '@/lib/api';
import { useI18n } from '@/i18n';

/** "Connect Nexus Mods / Takes 30 seconds!" — the one way out of a missing or rejected key. */
export function ConnectNexus({ description }: { description: string }) {
    const { t } = useI18n();
    return (
        <Panel>
            <EmptyState
                title={t('mods.browse.noKey')}
                description={description}
                action={<BlockLink to="/settings/nexus" variant="primary" size="md" tooltip={t('tips.mods.connect')} title={t('mods.browse.connect')} subtitle={t('mods.browse.connectSub')} />}
            />
        </Panel>
    );
}

export function NexusErrorState({ error, onRetry, retrying }: { error: unknown; onRetry: () => void; retrying: boolean }) {
    const { t } = useI18n();
    if (isApiError(error) && (error.code === 'NEXUS_NO_KEY' || error.code === 'NEXUS_KEY_INVALID')) return <ConnectNexus description={error.message} />;
    if (isApiError(error) && error.code === 'NEXUS_RATE_LIMITED') {
        return (
            <Panel>
                <EmptyState
                    title={t('mods.browse.rateLimited')}
                    description={t('mods.browse.rateLimitedHint')}
                    action={<BlockButton size="md" tooltip={t('tips.mods.retry')} title={t('common.retry')} subtitle={t('mods.browse.retrySub')} onClick={onRetry} loading={retrying} />}
                />
            </Panel>
        );
    }
    return (
        <Panel>
            <ErrorState error={error} onRetry={onRetry} retrying={retrying} />
        </Panel>
    );
}

export function NoNexus({ ctx, onInstallFile }: { ctx: InstallContext; onInstallFile: () => void }) {
    const { t } = useI18n();
    return (
        <Panel>
            <EmptyState
                title={t('mods.browse.noNexus', { game: ctx.game.name })}
                description={t('mods.browse.noNexusHint')}
                action={<BlockButton variant="primary" size="md" tooltip={t('tips.mods.addFromZip')} title={t('mods.page.addFromZip')} subtitle={t('mods.page.addFromZipSub')} onClick={onInstallFile} />}
            />
        </Panel>
    );
}
