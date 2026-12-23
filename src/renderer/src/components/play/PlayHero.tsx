/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/play/PlayHero.tsx
* 
* Hero panel of the Play screen with game art, facts, modloader status and launch buttons.
* 
*/
import { Link } from 'react-router-dom';
import type { ManagedGame } from '@shared/types';
import { BlockButton, BlockLink, Facts, FrameBox, Heading, Panel } from '@/components/ui';
import type { FactPart } from '@/components/ui';
import { GameArt } from '@/components/game/GameArt';
import { gameDisplayName } from '@/components/game/labels';
import { loaderShort, loaderSummary, neededLoaders } from '@/components/game/modloaders';
import { useGameDefinition } from '@/data';
import { useI18n } from '@/i18n';
import type { TFunction } from '@/i18n';
import type { LaunchControls } from './useLaunch';

/**
 * The game's description from its config (plain text: user configs are untrusted, and React
 * renders it as text), or the generic line.
 */
function aboutText(game: Pick<ManagedGame, 'variant'>, description: string | null | undefined, t: TFunction): string {
    if (game.variant === 'server') return t('play.about.server');
    return description?.trim() ? description.trim() : t('play.about.generic');
}

/** "17 mods ready to go · UE4SS v3.1.0-6 · DNA 1.2.0 · 7 updates waiting" from real data. */
function playFacts(game: ManagedGame, updateCount: number | null, t: TFunction): FactPart[] {
    if (!game.valid) return [{ em: t('play.facts.folderMissing') }];
    const parts: FactPart[] = [];
    if (game.installedModCount === 0) parts.push(t('play.facts.ready', { count: 0 }));
    else
        parts.push(
            <>
                <em>{t('play.facts.ready', { count: game.enabledModCount })}</em>
                {t('play.facts.readySuffix')}
            </>,
        );
    parts.push(...loaderSummary(game, t));
    if (updateCount !== null) {
        parts.push(
            updateCount > 0 ? (
                <Link to="/mods/installed" className="underline-offset-2 hover:underline focus-visible:underline">
                    <em>{t('play.facts.updates', { count: updateCount })}</em>
                    {t('play.facts.updatesSuffix')}
                </Link>
            ) : (
                t('play.facts.upToDate')
            ),
        );
    }
    return parts;
}

/**
 * The big panel: "Play <Game>", the facts line and the game's blurb on the left, key art on the
 * right, and the accent launch block across the bottom.
 */
export function PlayHero({ game, updateCount, launch }: { game: ManagedGame; updateCount: number | null; launch: LaunchControls }) {
    const { t } = useI18n();
    const definition = useGameDefinition(game.gameKey);
    const isServer = game.variant === 'server';
    const needed = neededLoaders(game);
    const hint = launch.reason === 'busy' ? t('play.launch.busy') : launch.reason === 'launching' ? t('play.launch.startingHint') : null;
    const subtitle =
        launch.reason === 'invalid'
            ? t('play.launch.invalidSub')
            : launch.reason === 'busy'
              ? t('play.launch.busySub')
              : launch.reason === 'launching'
                ? t('play.launch.startingSub')
                : game.installedModCount > 0
                  ? needed.length > 0
                      ? t('play.launch.loaderNeededSub', { loader: needed.map((kind) => loaderShort(t, kind)).join(' & ') })
                      : t('play.launch.withMods')
                  : t('play.launch.noMods');

    return (
        <Panel asChild padding="frame" className="flex flex-col gap-3">
            <section aria-labelledby="play-title">
                <div className="grid gap-2.5 md:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
                    <div className="flex min-w-0 flex-col gap-3.5 px-4 pt-4 pb-2.5 md:pt-[26px] md:pr-[26px] md:pl-[34px]">
                        <Heading id="play-title">{isServer ? t('play.serverHeading', { game: game.name }) : t('play.heading', { game: gameDisplayName(game, t) })}</Heading>
                        <Facts parts={playFacts(game, updateCount, t)} />
                        {game.valid ? (
                            <>
                                <p className="line-clamp-6 text-base leading-[1.6] [overflow-wrap:anywhere]">{aboutText(game, definition?.description, t)}</p>
                                {isServer ? null : <p className="text-base leading-[1.55]">{t('play.about.boring')}</p>}
                            </>
                        ) : (
                            <div role="alert" className="flex flex-col items-start gap-3.5">
                                <p className="text-base leading-[1.55]">{t('play.invalid.body', { game: gameDisplayName(game, t) })}</p>
                                <BlockLink to="/settings/games" size="md" tooltip={t('tips.play.fixInvalid')} title={t('play.invalid.fix')} subtitle={t('play.invalid.fixHint')} />
                            </div>
                        )}
                    </div>
                    <FrameBox className="order-first h-[200px] md:order-none md:h-[clamp(220px,calc(100vh-560px),336px)]">
                        <GameArt gameKey={game.gameKey} name={game.name} muted={!game.valid} className="size-full" />
                    </FrameBox>
                </div>
                <BlockButton
                    variant="accent"
                    size="lg"
                    tooltip={isServer ? t('tips.play.launchServer') : t('tips.play.launch', { game: gameDisplayName(game, t) })}
                    title={isServer ? t('play.launch.serverTitle', { game: game.name }) : t('play.launch.title', { game: gameDisplayName(game, t) })}
                    subtitle={subtitle}
                    onClick={() => launch.launch(false)}
                    disabled={launch.disabled}
                    loading={launch.pendingMode === 'mods'}
                    aria-describedby={hint ? 'launch-hint' : undefined}
                />
                <p id="launch-hint" className="sr-only" aria-live="polite">
                    {hint}
                </p>
            </section>
        </Panel>
    );
}

/**
 * The row of blocks under the panel: Load A Collection · Play Vanilla. Checking mods lives on the
 * Mods page; the facts line's "N updates waiting" links there.
 */
export function PlayActions({ game, launch }: { game: ManagedGame; launch: LaunchControls }) {
    const { t } = useI18n();
    const isServer = game.variant === 'server';
    const vanillaHint = isServer ? t('play.launch.vanillaServerHint') : t('play.launch.vanillaHint');
    return (
        <div className="grid grid-cols-1 gap-[22px] sm:grid-cols-2">
            <BlockLink to="/collections" tooltip={t('tips.play.loadCollection')} title={t('play.loadCollection.title')} subtitle={t('play.loadCollection.subtitle')} />
            <BlockButton
                tooltip={t('tips.play.vanilla', { game: game.name })}
                title={isServer ? t('play.launch.serverVanilla') : t('play.launch.vanilla', { game: gameDisplayName(game, t) })}
                subtitle={launch.showVanilla ? t('play.launch.vanillaSub') : t('play.launch.vanillaNothing')}
                onClick={() => launch.launch(true)}
                disabled={launch.disabled || !launch.showVanilla}
                loading={launch.pendingMode === 'vanilla'}
                aria-describedby="vanilla-hint"
            />
            <span id="vanilla-hint" className="sr-only">
                {vanillaHint}
            </span>
        </div>
    );
}
