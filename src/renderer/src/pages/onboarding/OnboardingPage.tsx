/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/onboarding/OnboardingPage.tsx
* 
* Renders the first-run guide that walks through games, Nexus key and integrations before finishing.
* 
*/
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AppLogo, BlockButton, Heading, Panel, Rule } from '@/components/ui';
import { useGames, useUiStore, useUpdateSettings } from '@/data';
import { useI18n } from '@/i18n';
import { DoneStep } from './DoneStep';
import { GamesStep } from './GamesStep';
import { LinksStep } from './LinksStep';
import { NexusStep } from './NexusStep';
import { OnboardingBackdrop } from './OnboardingBackdrop';

const STEPS = ['games', 'nexus', 'links', 'done'] as const;
type StepId = (typeof STEPS)[number];
/** "Step n of 3": the final "done" screen is not counted as a step. */
const COUNTED = STEPS.length - 1;

/** First-run guide: games → Nexus key → integrations → done. Every step except games is optional. */
export function OnboardingPage() {
    const { t } = useI18n();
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
        void navigate('/play', { replace: true });
    };
    const go = (delta: number) => setStep(STEPS[Math.min(STEPS.length - 1, Math.max(0, index + delta))]!);

    return (
        <div className="relative flex min-h-0 flex-1 overflow-hidden">
            <OnboardingBackdrop />
            <div className="relative flex min-h-0 flex-1 items-center justify-center px-4 py-6 [@media(max-height:720px)]:py-3">
                <div className="flex max-h-full w-full max-w-[760px] flex-col">
                    <Panel className="flex min-h-0 flex-col">
                        <header className="flex shrink-0 items-start gap-5 px-8 pt-7 pb-5 [@media(max-height:720px)]:pt-4 [@media(max-height:720px)]:pb-3">
                            <AppLogo className="mt-1 hidden size-16 shrink-0 sm:block [@media(max-height:720px)]:hidden" />
                            <div className="min-w-0 flex-1">
                                <Heading>{t('onboarding.title')}</Heading>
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
