/*###################################
 *
 * ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
 * src/renderer/src/pages/onboarding/GamesStep.tsx
 *
 * Renders the onboarding step where the user adds at least one detected or picked game.
 *
 */
import { DetectedGames } from '@/components/game/DetectedGames';
import { useConfigActions } from '@/components/game/configs/GameConfigsPanel';
import { BlockButton, Inset } from '@/components/ui';
import { PlainText } from '@/components/safe';
import { useGameCatalog, useGames } from '@/data';
import { useI18n } from '@/i18n';

/**
 * Step 1: add at least one game. The app ships no game configs, so this starts with the configs:
 * install one someone shared or make one from the game's folder; then the games found for the
 * installed configs (or a picked folder) are added.
 */
export function GamesStep() {
    const { t } = useI18n();
    const games = useGames().data ?? [];
    const catalog = useGameCatalog().data ?? [];
    const actions = useConfigActions();
    return (
        <>
            <p className="leading-relaxed text-text">{t('onboarding.games.description')}</p>
            <Inset className="flex flex-col gap-2.5 px-4 py-3">
                <h3 className="umh-h3 text-heading">{t('onboarding.games.configsTitle')}</h3>
                {catalog.length > 0 ? <PlainText as="p" text={catalog.map((c) => c.name).join('  ·  ')} className="text-sm text-text" /> : null}
                <p className="text-sm text-muted">{t('onboarding.games.configsHint')}</p>
                <div className="flex flex-wrap gap-2.5">
                    <BlockButton
                        size="sm"
                        variant={catalog.length === 0 ? 'primary' : 'default'}
                        tooltip={t('tips.configs.import')}
                        title={t('configs.import')}
                        onClick={actions.importConfig}
                        loading={actions.importing}
                    />
                    <BlockButton size="sm" tooltip={t('tips.configs.make')} title={t('configs.make')} onClick={actions.makeConfig} loading={actions.making} />
                </div>
            </Inset>
            {catalog.length > 0 ? <DetectedGames variant="onboarding" /> : null}
            {games.length === 0 ? <p className="text-sm text-muted">{t('onboarding.games.needOne')}</p> : null}
            {actions.editor}
        </>
    );
}
