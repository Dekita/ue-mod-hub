import { useState } from 'react';
import type { ReactNode } from 'react';
import { ArrowLeft, ArrowRight, Check, Gamepad2, KeyRound, Link2, PartyPopper } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Button, SettingRow, Switch } from '@/components/ui';
import { DetectedGames } from '@/components/game/DetectedGames';
import { GameArt } from '@/components/game/GameArt';
import { NexusAccount } from '@/components/nexus/NexusAccount';
import { NexusKeyForm } from '@/components/nexus/NexusKeyForm';
import { useGames, useNexusState, useSettings, useUiStore, useUpdateSettings } from '@/data';
import { cn } from '@/lib/cn';
import { GAME_ART_KEYS } from '@/theme/registry';
import { useT } from '@/i18n';

const STEPS = [
    { id: 'games', icon: Gamepad2 },
    { id: 'nexus', icon: KeyRound },
    { id: 'links', icon: Link2 },
    { id: 'done', icon: PartyPopper },
] as const;
type StepId = (typeof STEPS)[number]['id'];

/** First-run guide: games → Nexus key → integrations → done. Every step except games is optional. */
export function OnboardingPage() {
    const t = useT();
    const navigate = useNavigate();
    const dismiss = useUiStore((s) => s.dismissOnboarding);
    const { update } = useUpdateSettings();
    const [step, setStep] = useState<StepId>('games');
    const index = STEPS.findIndex((s) => s.id === step);
    const games = useGames().data ?? [];

    const finish = () => {
        dismiss();
        // persisted, so finishing or skipping setup holds across restarts
        update({ onboarded: true });
        navigate('/play', { replace: true });
    };
    const go = (delta: number) => setStep(STEPS[Math.min(STEPS.length - 1, Math.max(0, index + delta))]!.id);

    return (
        <div className="relative flex min-h-0 flex-1 overflow-hidden">
            <ArtColumn />
            <div className="flex min-w-0 flex-1 flex-col">
                <div className="flex shrink-0 items-center gap-4 border-b border-line px-8 py-3">
                    <ol className="flex flex-1 items-center gap-1" aria-label={t('onboarding.stepOf', { current: index + 1, total: STEPS.length })}>
                        {STEPS.map((s, i) => {
                            const Icon = s.id === 'done' || i >= index ? s.icon : Check;
                            return (
                                <li key={s.id} className="flex items-center gap-1" aria-current={i === index ? 'step' : undefined}>
                                    <span
                                        className={cn(
                                            'flex h-7 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium',
                                            i === index ? 'bg-primary text-on-primary' : i < index ? 'text-success-ink' : 'text-fg-subtle',
                                        )}
                                    >
                                        <Icon className="size-3.5" aria-hidden />
                                        {t(`onboarding.steps.${s.id}`)}
                                    </span>
                                    {i < STEPS.length - 1 ? <span className="h-px w-4 bg-line-strong" aria-hidden /> : null}
                                </li>
                            );
                        })}
                    </ol>
                    {step !== 'done' ? (
                        <Button variant="ghost" size="sm" onClick={finish}>
                            {t('onboarding.skip')}
                        </Button>
                    ) : null}
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto">
                    <div className="mx-auto w-full max-w-[620px] px-8 py-8">
                        {step === 'games' ? <GamesStep /> : null}
                        {step === 'nexus' ? <NexusStep onSaved={() => go(1)} /> : null}
                        {step === 'links' ? <LinksStep /> : null}
                        {step === 'done' ? <DoneStep /> : null}
                    </div>
                </div>

                <div className="flex shrink-0 items-center gap-3 border-t border-line bg-surface-1/60 px-8 py-3">
                    <span className="text-xs text-fg-subtle">{t('onboarding.stepOf', { current: index + 1, total: STEPS.length })}</span>
                    {step === 'games' && games.length === 0 ? <span className="text-xs text-fg-muted">· {t('onboarding.games.needOne')}</span> : null}
                    <div className="ml-auto flex gap-2">
                        {index > 0 && step !== 'done' ? (
                            <Button variant="ghost" icon={ArrowLeft} onClick={() => go(-1)}>
                                {t('common.back')}
                            </Button>
                        ) : null}
                        {step === 'done' ? (
                            <Button variant="primary" size="lg" iconRight={ArrowRight} onClick={finish}>
                                {t('onboarding.done.go')}
                            </Button>
                        ) : (
                            <Button variant="primary" iconRight={ArrowRight} onClick={() => go(1)} disabled={step === 'games' && games.length === 0}>
                                {t('common.next')}
                            </Button>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}

function ArtColumn() {
    const t = useT();
    const art = GAME_ART_KEYS.slice(0, 8);
    return (
        <div className="relative hidden w-[300px] shrink-0 overflow-hidden border-r border-line bg-surface-0 min-[1000px]:block xl:w-[360px]" aria-hidden>
            <div className="absolute inset-0 grid -rotate-6 scale-125 grid-cols-2 gap-2 opacity-60">
                {art.map((key) => (
                    <GameArt key={key} gameKey={key} name={key} className="aspect-video w-full rounded-md" />
                ))}
            </div>
            <div className="absolute inset-0 bg-gradient-to-t from-surface-0 via-surface-0/80 to-surface-0/30" />
            <div className="absolute inset-x-0 bottom-0 p-7">
                <img src="logo.webp" alt="" className="mb-4 size-14" />
                <div className="text-2xl font-semibold tracking-tight">{t('app.name')}</div>
                <p className="mt-1 text-sm text-fg-muted">{t('app.tagline')}</p>
            </div>
        </div>
    );
}

function StepHeading({ title, description }: { title: ReactNode; description: ReactNode }) {
    return (
        <div className="mb-6">
            <h1 className="text-2xl font-semibold tracking-tight" tabIndex={-1}>
                {title}
            </h1>
            <p className="mt-1.5 text-sm text-fg-muted">{description}</p>
        </div>
    );
}

function GamesStep() {
    const t = useT();
    const games = useGames().data ?? [];
    return (
        <>
            <p className="mb-1 text-sm font-medium text-primary-ink">{t('onboarding.title')}</p>
            <StepHeading title={t('onboarding.games.title')} description={`${t('onboarding.subtitle')} ${t('onboarding.games.description')}`} />
            {games.length ? (
                <div className="mb-4 flex items-center gap-2 rounded-lg border border-success/40 bg-success/10 px-3 py-2 text-sm text-success-ink" role="status">
                    <Check className="size-4" aria-hidden />
                    {t('onboarding.games.yourGames', { count: games.length })}
                </div>
            ) : null}
            <DetectedGames />
        </>
    );
}

function NexusStep({ onSaved }: { onSaved: () => void }) {
    const t = useT();
    const nexus = useNexusState().data;
    return (
        <>
            <StepHeading title={t('onboarding.nexus.title')} description={t('onboarding.nexus.description')} />
            <ul className="mb-6 flex flex-col gap-2">
                {(['why1', 'why2', 'why3'] as const).map((key) => (
                    <li key={key} className="flex gap-2.5 text-sm">
                        <Check className="mt-0.5 size-4 shrink-0 text-success-ink" aria-hidden />
                        <span>{t(`onboarding.nexus.${key}`)}</span>
                    </li>
                ))}
            </ul>
            <div className="rounded-xl border border-line bg-surface-1 p-4">
                {nexus?.account ? (
                    <NexusAccount state={nexus} />
                ) : (
                    <>
                        <p className="mb-3 text-sm text-fg-muted">{t('onboarding.nexus.howTo')}</p>
                        <NexusKeyForm onSaved={onSaved} />
                    </>
                )}
            </div>
            <p className="mt-3 text-xs text-fg-muted">{t('onboarding.nexus.privacy')}</p>
            {!nexus?.account ? <p className="mt-1 text-xs text-fg-subtle">{t('onboarding.nexus.skipHint')}</p> : null}
        </>
    );
}

function LinksStep() {
    const t = useT();
    const settings = useSettings().data;
    const { update } = useUpdateSettings();
    return (
        <>
            <StepHeading title={t('onboarding.links.title')} description={t('onboarding.links.description')} />
            <div className="divide-y divide-line rounded-xl border border-line bg-surface-1 px-4">
                <SettingRow
                    title={t('settings.integrations.nxm')}
                    description={t('settings.integrations.nxmDescription')}
                    control={(p) => <Switch {...p} checked={settings?.integrations.nxmLinks ?? false} onCheckedChange={(v) => update({ integrations: { nxmLinks: v } })} />}
                />
                <SettingRow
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
        <div className="text-center">
            <div className="mx-auto mb-5 flex size-14 items-center justify-center rounded-2xl bg-success/15 text-success-ink">
                <PartyPopper className="size-7" aria-hidden />
            </div>
            <StepHeading title={t('onboarding.done.title')} description={t('onboarding.done.description')} />
            <div className="mx-auto grid max-w-md grid-cols-3 gap-2">
                {games.slice(0, 6).map((g) => (
                    <div key={g.id} className="overflow-hidden rounded-lg border border-line">
                        <GameArt gameKey={g.gameKey} name={g.name} className="aspect-video w-full" />
                    </div>
                ))}
            </div>
        </div>
    );
}
