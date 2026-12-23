/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/onboarding/NexusStep.tsx
* 
* Onboarding step that lets the user optionally connect a Nexus Mods API key.
* 
*/
import { BlockButton } from '@/components/ui';
import { openExternal } from '@/components/safe';
import { NEXUS_API_KEYS_URL, NexusKeyForm } from '@/components/nexus/NexusKeyForm';
import { useNexusState } from '@/data';
import { useI18n } from '@/i18n';

/** Step 2 (optional): connect a Nexus Mods API key. */
export function NexusStep({ onSaved }: { onSaved: () => void }) {
    const { t } = useI18n();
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
                        <BlockButton size="md" title={t('onboarding.nexus.getKeyTitle')} subtitle={t('onboarding.nexus.getKeySub')} onClick={() => void openExternal(NEXUS_API_KEYS_URL)} />
                        <p className="min-w-[220px] flex-1 text-sm text-muted">{t('onboarding.nexus.howTo')}</p>
                    </div>
                    <NexusKeyForm variant="onboarding" onSaved={onSaved} />
                    <p className="text-sm text-muted">{t('onboarding.nexus.skipHint')}</p>
                </>
            )}
        </>
    );
}
