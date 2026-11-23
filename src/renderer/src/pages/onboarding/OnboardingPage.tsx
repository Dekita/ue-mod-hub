import { useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Badge, BlockButton, ErrorState, Facts, FrameBox, Heading, Input, Panel, Rule, SettingRow, Skeleton, Switch } from '@/components/ui';
import { openExternal } from '@/components/safe';
import { GameArt } from '@/components/game/GameArt';
import { gamePlatformLabel } from '@/components/game/labels';
import { NEXUS_API_KEYS_URL } from '@/components/nexus/NexusKeyForm';
import { useActiveGame, useCommandMutation, useCommandQuery, useGameCatalog, useGames, useNexusState, useSettings, useUiStore, useUpdateSettings } from '@/data';
import { errorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { backgroundUrl } from '@/theme/registry';
import { useT } from '@/i18n';

const STEPS = ['games', 'nexus', 'links', 'done'] as const;
type StepId = (typeof STEPS)[number];
/** "Step n of 3": the final "done" screen is not counted as a step. */
const COUNTED = STEPS.length - 1;

/** First-run guide: games → Nexus key → integrations → done. Every step except games is optional. */
export function OnboardingPage() {
    const t = useT();
    const navigate = useNavigate();
    const dismiss = useUiStore((s) => s.dismissOnboarding);
    const { update } = useUpdateSettings();
    const [step, setStep] = useState<StepId>('games');
    const index = STEPS.indexOf(step);
    const games = useGames().data ?? [];

    const finish = () => {
        dismiss();
        // persisted, so finishing or skipping setup holds across restarts
        update({ onboarded: true });
        navigate('/play', { replace: true });
    };
    const go = (delta: number) => setStep(STEPS[Math.min(STEPS.length - 1, Math.max(0, index + delta))]!);

    return (
        <div className="relative flex min-h-0 flex-1 overflow-hidden">
            <OnboardingBackdrop />
            <div className="relative flex min-h-0 flex-1 items-center justify-center px-4 py-6 [@media(max-height:720px)]:py-3">
                <div className="flex max-h-full w-full max-w-[760px] flex-col">
                    <Panel className="flex min-h-0 flex-col">
                        <header className="flex shrink-0 items-start gap-5 px-8 pt-7 pb-5 [@media(max-height:720px)]:pt-4 [@media(max-height:720px)]:pb-3">
                            <img src="logo.webp" alt="" className="mt-1 hidden size-16 shrink-0 sm:block [@media(max-height:720px)]:hidden" draggable={false} />
                            <div className="min-w-0 flex-1">
                                <Heading className="[@media(max-height:720px)]:text-[1.75rem]">{t('onboarding.title')}</Heading>
                                <p className="mt-1 text-[0.875rem] text-muted">{t('onboarding.tagline')}</p>
                            </div>
                        </header>
                        <Rule />
                        <section className="scroll-float flex min-h-0 flex-col gap-4 overflow-y-auto px-8 py-6 [@media(max-height:720px)]:py-4" aria-labelledby="onboarding-step-title">
                            <div>
                                <p className="text-sm font-bold text-acc-text">
                                    {step === 'done' ? t('onboarding.allDone') : t('onboarding.stepOf', { current: index + 1, total: COUNTED })}
                                </p>
                                <Heading level={2} id="onboarding-step-title" className="mt-0.5">
                                    {t(`onboarding.${step}.title`)}
                                </Heading>
                            </div>
                            {step === 'games' ? <GamesStep /> : null}
                            {step === 'nexus' ? <NexusStep onSaved={() => go(1)} /> : null}
                            {step === 'links' ? <LinksStep /> : null}
                            {step === 'done' ? <DoneStep /> : null}
                        </section>
                        <Rule />
                        <footer className="shrink-0 px-8 pt-5 pb-7 [@media(max-height:720px)]:pt-4 [@media(max-height:720px)]:pb-5">
                            {step === 'done' ? (
                                <div className="flex justify-center">
                                    <BlockButton variant="accent" size="lg" className="w-full max-w-[360px]" title={t('onboarding.goTitle')} subtitle={t('onboarding.goSub')} onClick={finish} />
                                </div>
                            ) : (
                                <div className="grid grid-cols-3 gap-[22px]">
                                    {index > 0 ? <BlockButton title={t('common.back')} subtitle={t('onboarding.backSub')} onClick={() => go(-1)} /> : <span aria-hidden />}
                                    <BlockButton title={t('onboarding.skipTitle')} subtitle={t('onboarding.skipSub')} onClick={finish} />
                                    <BlockButton
                                        variant="accent"
                                        title={t('common.next')}
                                        subtitle={t(`onboarding.nextSub.${step}`)}
                                        onClick={() => go(1)}
                                        disabled={step === 'games' && games.length === 0}
                                    />
                                </div>
                            )}
                        </footer>
                    </Panel>
                </div>
            </div>
        </div>
    );
}

/** The dim game art behind the panel; falls back to a first game (or Palworld) before one is active. */
function OnboardingBackdrop() {
    const appearance = useSettings().data?.appearance;
    const catalog = useGameCatalog().data;
    const { game, games } = useActiveGame();
    const fallbackKey = games[0]?.gameKey ?? 'palworld';
    const url =
        backgroundUrl(appearance?.background, catalog, game?.gameKey) ??
        backgroundUrl(`${fallbackKey}:1`, catalog, null) ??
        backgroundUrl('palworld:1', catalog, null) ??
        catalog?.find((def) => def.art.backgrounds.length > 0)?.art.backgrounds[0] ??
        null;
    const amount = Math.min(1, Math.max(0, appearance?.backgroundOpacity ?? 0.35));
    if (!url || amount === 0) return null;
    return (
        <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
            <img key={url} src={url} alt="" draggable={false} decoding="async" className="size-full animate-fade-in object-cover" style={{ opacity: 0.04 + amount * 0.34 }} />
        </div>
    );
}

function GamesStep() {
    const t = useT();
    const games = useGames().data ?? [];
    const detect = useCommandQuery('games.detect');
    const add = useCommandMutation('games.add', { successToast: (game) => t('settings.games.added', { name: game.name }) });
    const pick = useCommandMutation('games.pickAndAdd', { successToast: (game) => (game ? t('settings.games.added', { name: game.name }) : null) });
    const list = detect.data ?? [];

    return (
        <>
            <p className="leading-relaxed text-text">{t('onboarding.games.description')}</p>
            <div className="flex items-center gap-4">
                <div className="min-w-0 flex-1" aria-live="polite">
                    <Facts
                        parts={[
                            detect.isFetching ? t('onboarding.games.scanning') : detect.data ? t('onboarding.games.found', { count: list.length }) : null,
                            games.length ? { em: t('onboarding.games.yourGames', { count: games.length }) } : null,
                        ]}
                    />
                </div>
                <BlockButton size="xs" title={t('onboarding.games.rescan')} onClick={() => void detect.refetch()} disabled={detect.isFetching} />
            </div>

            {detect.isLoading ? (
                <div className="flex flex-col gap-3">
                    {[0, 1, 2].map((i) => (
                        <Skeleton key={i} className="h-[60px]" />
                    ))}
                </div>
            ) : detect.isError ? (
                <ErrorState size="sm" error={detect.error} onRetry={() => void detect.refetch()} />
            ) : list.length === 0 ? (
                <p className="umh-inset px-5 py-4 text-muted">{t('onboarding.games.noneFound')}</p>
            ) : (
                <ul className="flex flex-col">
                    {list.map((g, i) => {
                        const adding = add.isPending && add.variables?.path === g.path;
                        return (
                            <li key={`${g.gameKey}:${g.path}`} className={cn('flex items-center gap-4 py-3', i > 0 && 'border-t-3 border-edge')}>
                                <FrameBox className="aspect-video w-24 shrink-0">
                                    <GameArt gameKey={g.gameKey} name={g.name} className="size-full" />
                                </FrameBox>
                                <div className="min-w-0 flex-1">
                                    <div className="truncate text-[1rem] font-extrabold text-heading">
                                        {g.name} <span className="text-sm font-normal text-muted">· {gamePlatformLabel(g, t)}</span>
                                    </div>
                                    <div className="selectable truncate font-mono text-[13px] text-muted" title={g.path}>
                                        {g.path}
                                    </div>
                                </div>
                                {g.alreadyManaged ? (
                                    <Badge variant="flag" tone="success" size="md">
                                        {t('onboarding.games.added')}
                                    </Badge>
                                ) : (
                                    <BlockButton
                                        size="xs"
                                        variant="primary"
                                        title={t('onboarding.games.addGame')}
                                        loading={adding}
                                        disabled={add.isPending && !adding}
                                        onClick={() => add.mutate({ path: g.path })}
                                    />
                                )}
                            </li>
                        );
                    })}
                </ul>
            )}

            <div className="umh-inset flex flex-wrap items-center gap-x-5 gap-y-3 px-4 py-3">
                <p className="min-w-[220px] flex-1 text-sm text-muted">
                    <strong className="font-bold text-text">{t('onboarding.games.cantSee')}</strong> {t('onboarding.games.addFolderHint')}
                </p>
                <BlockButton size="sm" title={t('onboarding.games.pickTitle')} subtitle={t('onboarding.games.pickSub')} onClick={() => pick.mutate()} loading={pick.isPending} />
            </div>
            {games.length === 0 ? <p className="text-sm text-muted">{t('onboarding.games.needOne')}</p> : null}
        </>
    );
}

function NexusStep({ onSaved }: { onSaved: () => void }) {
    const t = useT();
    const nexus = useNexusState().data;
    const account = nexus?.account;
    return (
        <>
            <p className="leading-relaxed text-text">{t('onboarding.nexus.why')}</p>
            {account ? (
                <p className="umh-inset px-5 py-4 text-text" role="status">
                    <strong className="font-extrabold text-heading">{t('onboarding.nexus.connected', { name: account.name })}</strong>{' '}
                    {account.isPremium ? t('onboarding.nexus.connectedPremium') : t('onboarding.nexus.connectedFree')}
                </p>
            ) : (
                <>
                    <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
                        <BlockButton size="sm" className="min-w-[220px]" title={t('onboarding.nexus.getKeyTitle')} subtitle={t('onboarding.nexus.getKeySub')} onClick={() => void openExternal(NEXUS_API_KEYS_URL)} />
                        <p className="min-w-[220px] flex-1 text-sm text-muted">{t('onboarding.nexus.howTo')}</p>
                    </div>
                    <KeyForm onSaved={onSaved} />
                    <p className="text-sm text-muted">{t('onboarding.nexus.skipHint')}</p>
                </>
            )}
        </>
    );
}

/** Write-only key field: the key goes to main and the field is cleared; it is never shown again. */
function KeyForm({ onSaved }: { onSaved: () => void }) {
    const t = useT();
    const [key, setKey] = useState('');
    const [error, setError] = useState<string | null>(null);
    const save = useCommandMutation('nexus.setApiKey', {
        errorToast: false,
        successToast: t('settings.nexus.saved'),
        onSuccess: () => {
            setKey('');
            setError(null);
            onSaved();
        },
        onError: (e) => setError(t('onboarding.nexus.keyError', { error: errorMessage(e) })),
    });

    const submit = (event: FormEvent) => {
        event.preventDefault();
        const value = key.trim();
        if (value.length < 8) {
            setError(t('onboarding.nexus.tooShort'));
            return;
        }
        save.mutate({ key: value });
    };

    return (
        <form onSubmit={submit} className="flex flex-col gap-2" autoComplete="off">
            <label htmlFor="onboarding-api-key" className="text-base font-bold text-heading">
                {t('onboarding.nexus.keyLabel')}
            </label>
            <div className="flex gap-3">
                <Input
                    id="onboarding-api-key"
                    type="password"
                    value={key}
                    onChange={(e) => {
                        setKey(e.target.value);
                        setError(null);
                    }}
                    placeholder={t('onboarding.nexus.keyPlaceholder')}
                    invalid={!!error}
                    aria-describedby="onboarding-api-key-result"
                    spellCheck={false}
                    autoComplete="off"
                    containerClassName="flex-1"
                    maxLength={512}
                />
                <BlockButton type="submit" size="sm" variant="primary" title={t('onboarding.nexus.saveKey')} loading={save.isPending} disabled={!key.trim()} />
            </div>
            <KeyResult id="onboarding-api-key-result" error={error} pending={save.isPending}>
                {t('onboarding.nexus.keyHint')}
            </KeyResult>
        </form>
    );
}

function KeyResult({ id, error, pending, children }: { id: string; error: string | null; pending: boolean; children: ReactNode }) {
    const t = useT();
    if (error)
        return (
            <p id={id} role="alert" className="text-sm font-semibold text-danger-ink">
                {error}
            </p>
        );
    return (
        <p id={id} className="text-sm text-muted" aria-live="polite">
            {pending ? t('onboarding.nexus.checking') : children}
        </p>
    );
}

function LinksStep() {
    const t = useT();
    const settings = useSettings().data;
    const { update } = useUpdateSettings();
    return (
        <>
            <p className="leading-relaxed text-text">{t('onboarding.links.description')}</p>
            <div className="flex flex-col">
                <SettingRow
                    className="py-3"
                    title={t('settings.integrations.nxm')}
                    description={t('settings.integrations.nxmDescription')}
                    control={(p) => <Switch {...p} checked={settings?.integrations.nxmLinks ?? false} onCheckedChange={(v) => update({ integrations: { nxmLinks: v } })} />}
                />
                <Rule />
                <SettingRow
                    className="py-3"
                    title={t('settings.integrations.discord')}
                    description={t('settings.integrations.discordDescription')}
                    control={(p) => <Switch {...p} checked={settings?.integrations.discordRpc ?? false} onCheckedChange={(v) => update({ integrations: { discordRpc: v } })} />}
                />
            </div>
        </>
    );
}

function DoneStep() {
    const t = useT();
    const games = useGames().data ?? [];
    return (
        <>
            <p className="leading-relaxed text-text">{t('onboarding.done.description')}</p>
            {games.length ? (
                <ul className="flex flex-wrap gap-x-[22px] gap-y-4 py-1">
                    {games.slice(0, 6).map((g) => (
                        <li key={g.id} className="flex w-[148px] flex-col gap-2">
                            <FrameBox className="aspect-video w-full">
                                <GameArt gameKey={g.gameKey} name={g.name} className="size-full" />
                            </FrameBox>
                            <span className="line-clamp-2 text-sm leading-snug font-bold text-heading">
                                {g.name}
                            </span>
                        </li>
                    ))}
                </ul>
            ) : null}
        </>
    );
}
