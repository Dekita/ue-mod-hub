import { AlertTriangle, CheckCircle2, Cog, FolderOpen, Package, Play, PowerOff, Server, Settings2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { ManagedGame } from '@shared/types';
import { Badge, Button, Tooltip } from '@/components/ui';
import { PlainText } from '@/components/safe';
import { GameArt } from '@/components/game/GameArt';
import { gamePlatformLabel, needsModloader } from '@/components/game/labels';
import { useCommandMutation } from '@/data';
import { useT } from '@/i18n';
import { useLaunch } from './useLaunch';

/** The game's home: artwork, identity, status and the launch buttons. */
export function PlayHero({ game, updateCount }: { game: ManagedGame; updateCount: number | null }) {
    const t = useT();
    const reveal = useCommandMutation('app.reveal');
    const { modloader } = game;

    return (
        <section aria-labelledby="play-title" className="overflow-hidden rounded-xl border border-line bg-surface-1 shadow-sm">
            <div className="relative aspect-[21/9] max-h-[min(300px,38vh)] min-h-[150px] w-full overflow-hidden bg-surface-2">
                <GameArt gameKey={game.gameKey} name={game.name} muted={!game.valid} className="absolute inset-0 size-full" />
                <div aria-hidden className="absolute inset-x-0 bottom-0 h-2/5 bg-linear-to-t from-surface-1 via-surface-1/60 to-transparent" />
            </div>
            <div className="relative -mt-10 flex flex-wrap items-end gap-x-6 gap-y-4 px-5 pb-5">
                <div className="min-w-0 flex-1 basis-[280px]">
                    <div className="flex flex-wrap items-center gap-2">
                        <h1 id="play-title" className="text-2xl font-semibold tracking-tight text-fg [text-shadow:0_1px_12px_var(--c-surface-1)]">
                            {game.name}
                        </h1>
                        <Badge size="md" icon={game.variant === 'server' ? Server : undefined}>
                            {gamePlatformLabel(game, t)}
                        </Badge>
                        {game.custom ? <Badge size="md">{t('settings.games.custom')}</Badge> : null}
                    </div>
                    <ul className="mt-2 flex flex-wrap items-center gap-1.5" aria-label={t('play.status')}>
                        <li>
                            <Badge tone={game.installedModCount ? 'primary' : 'neutral'} icon={Package}>
                                {t('play.modsChip', { count: game.installedModCount, enabled: game.enabledModCount })}
                            </Badge>
                        </li>
                        {modloader.state !== 'unsupported' ? (
                            <li>
                                <Badge tone={modloader.state === 'installed' ? 'success' : needsModloader(game) ? 'warning' : 'neutral'} icon={Cog}>
                                    {modloader.state === 'installed'
                                        ? t('play.loaderChip.installed', { version: modloader.installedVersion ?? '' }).trim()
                                        : needsModloader(game)
                                          ? t('play.loaderChip.needed')
                                          : t('play.loaderChip.notInstalled')}
                                </Badge>
                            </li>
                        ) : null}
                        {updateCount !== null ? (
                            <li>
                                {updateCount > 0 ? (
                                    <Link to="/mods" className="rounded-full focus-visible:outline-2 focus-visible:outline-focus">
                                        <Badge tone="info">{t('play.updatesChip', { count: updateCount })}</Badge>
                                    </Link>
                                ) : (
                                    <Badge icon={CheckCircle2}>{t('play.upToDate')}</Badge>
                                )}
                            </li>
                        ) : null}
                    </ul>
                    <div className="mt-2.5 flex min-w-0 items-center gap-2 text-xs">
                        <span className="shrink-0 text-fg-subtle">{t('settings.games.path')}</span>
                        <span className="min-w-0 truncate font-mono text-2xs text-fg-muted selectable" title={game.path}>
                            <PlainText text={game.path} className={game.valid ? undefined : 'text-warning-ink line-through decoration-warning/50'} />
                        </span>
                        <Button
                            size="sm"
                            variant="ghost"
                            icon={FolderOpen}
                            className="-my-1 shrink-0"
                            disabled={!game.valid}
                            onClick={() => reveal.mutate({ target: { kind: 'game', gameId: game.id } })}
                        >
                            {t('common.openFolder')}
                        </Button>
                    </div>
                </div>
                {game.valid ? <LaunchActions game={game} /> : null}
            </div>
            {!game.valid ? (
                <div role="alert" className="flex flex-wrap items-start gap-3 border-t border-warning/30 bg-warning/10 px-5 py-3">
                    <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning-ink" aria-hidden />
                    <div className="min-w-0 flex-1 basis-[240px]">
                        <p className="text-sm font-medium text-warning-ink">{t('play.invalid.title')}</p>
                        <p className="text-xs text-fg-muted">{t('play.invalid.body', { game: game.name })}</p>
                    </div>
                    <Button asChild size="sm" variant="primary">
                        <Link to="/settings/games">
                            <Settings2 className="size-3.5" aria-hidden />
                            {t('play.openGameSettings')}
                        </Link>
                    </Button>
                </div>
            ) : null}
        </section>
    );
}

function LaunchActions({ game }: { game: ManagedGame }) {
    const t = useT();
    const launch = useLaunch(game);
    const isServer = game.variant === 'server';
    const vanillaHint = isServer ? t('play.launch.vanillaServerHint') : t('play.launch.vanillaHint');
    const hint =
        launch.reason === 'busy'
            ? t('play.launch.busy')
            : launch.reason === 'launching'
              ? t('play.launch.startingHint')
              : launch.showVanilla
                ? vanillaHint
                : null;

    return (
        <div className="flex max-w-full flex-col items-stretch gap-1.5 sm:items-end">
            <div className="flex flex-wrap gap-2 sm:justify-end">
                {launch.showVanilla ? (
                    <Tooltip content={vanillaHint}>
                        <Button
                            size="lg"
                            variant="secondary"
                            icon={PowerOff}
                            onClick={() => launch.launch(true)}
                            disabled={launch.disabled}
                            loading={launch.pendingMode === 'vanilla'}
                            aria-describedby={hint ? 'launch-hint' : undefined}
                        >
                            {isServer ? t('play.launch.serverVanilla') : t('play.launch.vanilla')}
                        </Button>
                    </Tooltip>
                ) : null}
                <Button
                    size="lg"
                    variant="primary"
                    icon={isServer ? Server : Play}
                    className="min-w-36 flex-1 sm:flex-none"
                    onClick={() => launch.launch(false)}
                    disabled={launch.disabled}
                    loading={launch.pendingMode === 'mods'}
                    aria-describedby={hint ? 'launch-hint' : undefined}
                >
                    {launch.reason === 'launching'
                        ? isServer
                            ? t('play.launch.serverStartingShort')
                            : t('play.launch.startingShort')
                        : isServer
                          ? t('play.launch.server')
                          : t('play.launch.play')}
                </Button>
            </div>
            {hint ? (
                <p id="launch-hint" className="max-w-[420px] text-2xs text-fg-muted sm:text-right" aria-live="polite">
                    {hint}
                </p>
            ) : null}
        </div>
    );
}
