/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/settings/NexusSection.tsx
* 
* Renders the Nexus Mods account settings showing who is connected with options to change or forget
* the key.
* 
*/
import { useState } from 'react';
import { BlockButton, ErrorState, Inset, Panel, Skeleton, confirm } from '@/components/ui';
import { NexusAccount } from '@/components/nexus/NexusAccount';
import { NexusKeyForm } from '@/components/nexus/NexusKeyForm';
import { useCommandMutation, useNexusState } from '@/data';
import { useI18n } from '@/i18n';

/** "Nexus Mods Account": who is connected, the hidden saved key, Change / Forget. */
export function NexusSection() {
    const { t } = useI18n();
    const nexus = useNexusState();
    const [changing, setChanging] = useState(false);
    const clear = useCommandMutation('nexus.clearApiKey', { successToast: t('settings.nexus.cleared') });

    const onClear = async () => {
        const ok = await confirm({
            title: t('settings.nexus.clearTitle'),
            description: t('settings.nexus.clearBody'),
            confirmLabel: t('settings.nexus.clear'),
            tone: 'danger',
        });
        if (ok) clear.mutate();
    };

    const state = nexus.data;
    const hasKey = state?.hasKey ?? false;

    return (
        <Panel asChild padding="md" className="flex flex-col gap-3">
            <section aria-labelledby="nexus-title">
                <h2 id="nexus-title" className="umh-h2">
                    {t('settings.nexus.title')}
                </h2>
                {nexus.isLoading ? (
                    <Skeleton className="h-28" />
                ) : nexus.isError ? (
                    <ErrorState size="sm" error={nexus.error} onRetry={() => void nexus.refetch()} />
                ) : (
                    <>
                        {state?.account ? (
                            <NexusAccount state={state} />
                        ) : (
                            <div>
                                <p className="text-[1rem] font-extrabold text-heading">{t('settings.nexus.notConnected')}</p>
                                <p className="text-sm text-muted">{t('settings.nexus.notConnectedHint')}</p>
                            </div>
                        )}
                        {hasKey && !changing ? (
                            <>
                                <Inset className="px-3.5 py-2.5 text-muted">{t('settings.nexus.keySaved')}</Inset>
                                <div className="grid grid-cols-2 gap-3">
                                    <BlockButton size="sm" tooltip={t('tips.settings.changeKey')} title={t('settings.nexus.changeKey')} onClick={() => setChanging(true)} />
                                    <BlockButton size="sm" tooltip={t('tips.settings.forgetKey')} title={t('settings.nexus.forgetKey')} onClick={() => void onClear()} loading={clear.isPending} />
                                </div>
                            </>
                        ) : (
                            <>
                                <NexusKeyForm replacing={hasKey} autoFocus={changing} onSaved={() => setChanging(false)} />
                                {hasKey ? <BlockButton size="xs" variant="ghost" className="self-start" title={t('settings.nexus.keepKey')} onClick={() => setChanging(false)} /> : null}
                                <p className="text-sm text-muted">{t('onboarding.nexus.privacy')}</p>
                            </>
                        )}
                    </>
                )}
            </section>
        </Panel>
    );
}
