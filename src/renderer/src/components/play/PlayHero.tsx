import type { ManagedGame } from '@shared/types';
import { BlockButton, BlockLink, Facts, FrameBox, Heading, Panel } from '@/components/ui';
import type { FactPart } from '@/components/ui';
import { GameArt } from '@/components/game/GameArt';
import { needsModloader } from '@/components/game/labels';
import { useGameDefinition } from '@/data';
import { useT } from '@/i18n';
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

/** "17 mods ready to go · UE4SS v3.1.0-6 · 7 updates waiting" from real data. */
export function playFacts(game: ManagedGame, updateCount: number | null, t: TFunction): FactPart[] {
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
    const { modloader } = game;
    if (modloader.state === 'installed') {
        parts.push(modloader.installedVersion ? t('play.facts.loader', { version: modloader.installedVersion }) : t('play.facts.loaderInstalled'));
    } else if (modloader.state === 'notInstalled') {
        parts.push(needsModloader(game) ? { em: t('play.facts.loaderNeeded') } : t('play.facts.loaderMissing'));
    }
    if (updateCount !== null) {
        parts.push(
            updateCount > 0 ? (
                <>
                    <em>{t('play.facts.updates', { count: updateCount })}</em>
                    {t('play.facts.updatesSuffix')}
                </>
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
    const t = useT();
    const definition = useGameDefinition(game.gameKey);
    const isServer = game.variant === 'server';
    const hint = launch.reason === 'busy' ? t('play.launch.busy') : launch.reason === 'launching' ? t('play.launch.startingHint') : null;
    const subtitle =
        launch.reason === 'invalid'
            ? t('play.launch.invalidSub')
            : launch.reason === 'busy'
              ? t('play.launch.busySub')
              : launch.reason === 'launching'
                ? t('play.launch.startingSub')
                : game.installedModCount > 0
                  ? t('play.launch.withMods')
                  : t('play.launch.noMods');

    return (
        <Panel asChild className="flex flex-col gap-3 p-2.5">
            <section aria-labelledby="play-title">
                <div className="grid gap-2.5 md:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
                    <div className="flex min-w-0 flex-col gap-3.5 px-4 pt-4 pb-2.5 md:pt-[26px] md:pr-[26px] md:pl-[34px]">
                        <Heading id="play-title" className="max-[1100px]:text-[1.75rem]">{isServer ? t('play.serverHeading', { game: game.name }) : t('play.heading', { game: game.name })}</Heading>
                        <Facts parts={playFacts(game, updateCount, t)} />
                        {game.valid ? (
                            <>
                                <p className="line-clamp-6 text-base leading-[1.6] [overflow-wrap:anywhere]">{aboutText(game, definition?.description, t)}</p>
                                {isServer ? null : <p className="text-base leading-[1.55]">{t('play.about.boring')}</p>}
                            </>
                        ) : (
                            <div role="alert" className="flex flex-col items-start gap-3.5">
                                <p className="text-base leading-[1.55]">{t('play.invalid.body', { game: game.name })}</p>
                                <BlockLink to="/settings/games" size="sm" title={t('play.invalid.fix')} subtitle={t('play.invalid.fixHint')} />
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
                    title={isServer ? t('play.launch.serverTitle', { game: game.name }) : t('play.launch.title', { game: game.name })}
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

/** The row of three default blocks under the panel: Check Mods · Load New Modlist · Play Vanilla. */
export function PlayActions({ game, launch }: { game: ManagedGame; launch: LaunchControls }) {
    const t = useT();
    const isServer = game.variant === 'server';
    const vanillaHint = isServer ? t('play.launch.vanillaServerHint') : t('play.launch.vanillaHint');
    return (
        <div className="grid grid-cols-1 gap-[22px] sm:grid-cols-3">
            <BlockLink to="/mods/installed" title={t('play.checkMods.title')} subtitle={t('play.checkMods.subtitle')} />
            <BlockLink to="/mods/lists" title={t('play.loadList.title')} subtitle={t('play.loadList.subtitle')} />
            <BlockButton
                title={isServer ? t('play.launch.serverVanilla') : t('play.launch.vanilla', { game: game.name })}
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
