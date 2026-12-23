/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/nexus/NexusKeyForm.tsx
* 
* Form for entering and saving a Nexus Mods API key.
* 
*/
import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import { BlockButton, Button, ExternalLinkIcon, Input } from '@/components/ui';
import { openExternal } from '@/components/safe';
import { useCommandMutation } from '@/data';
import { errorMessage } from '@/lib/api';
import { useI18n } from '@/i18n';
import type { TFunction } from '@/i18n';

export const NEXUS_API_KEYS_URL = 'https://next.nexusmods.com/settings/api-keys';

/** Settings shows a compact form with its own "get a key" link; onboarding explains more around it. */
export type NexusKeyFormVariant = 'settings' | 'onboarding';

function copyFor(variant: NexusKeyFormVariant, t: TFunction, replacing: boolean) {
    if (variant === 'onboarding') {
        return {
            label: t('onboarding.nexus.keyLabel'),
            placeholder: t('onboarding.nexus.keyPlaceholder'),
            save: t('onboarding.nexus.saveKey'),
            hint: t('onboarding.nexus.keyHint'),
            tooShort: t('onboarding.nexus.tooShort'),
            failed: (error: string) => t('onboarding.nexus.keyError', { error }),
        };
    }
    return {
        label: t('settings.nexus.keyLabel'),
        placeholder: t('settings.nexus.keyPlaceholder'),
        save: replacing ? t('settings.nexus.replace') : t('settings.nexus.save'),
        hint: t('settings.nexus.keyHint'),
        tooShort: t('settings.nexus.tooShort'),
        failed: (error: string) => error,
    };
}

/**
 * Write-only API key form: the key is sent to main and the field is cleared; the app never shows
 * a stored key again.
 */
export function NexusKeyForm({
    onSaved,
    autoFocus,
    replacing = false,
    variant = 'settings',
}: {
    onSaved?: () => void;
    autoFocus?: boolean;
    replacing?: boolean;
    variant?: NexusKeyFormVariant;
}) {
    const { t } = useI18n();
    const id = useId();
    const inputId = `${id}-key`;
    const resultId = `${id}-result`;
    const copy = copyFor(variant, t, replacing);
    const [key, setKey] = useState('');
    const [error, setError] = useState<string | null>(null);
    const save = useCommandMutation('nexus.setApiKey', {
        // The key is the call's argument: never keep it in the MutationCache once it is done.
        gcTime: 0,
        errorToast: false,
        successToast: t('settings.nexus.saved'),
        onSuccess: () => {
            setKey('');
            setError(null);
            onSaved?.();
        },
        onError: (e) => setError(copy.failed(errorMessage(e))),
    });

    const submit = (event: FormEvent) => {
        event.preventDefault();
        const value = key.trim();
        if (value.length < 8) {
            setError(copy.tooShort);
            return;
        }
        // reset() drops the finished call and the key with it; if the form unmounted first, gcTime 0 does.
        save.mutate({ key: value }, { onSettled: () => save.reset() });
    };

    return (
        <form onSubmit={submit} className="flex flex-col gap-2" autoComplete="off">
            <label htmlFor={inputId} className="text-base font-bold text-heading">
                {copy.label}
            </label>
            <div className="flex gap-3">
                <Input
                    id={inputId}
                    type="password"
                    value={key}
                    onChange={(e) => {
                        setKey(e.target.value);
                        setError(null);
                    }}
                    placeholder={copy.placeholder}
                    invalid={!!error}
                    aria-describedby={resultId}
                    spellCheck={false}
                    autoComplete="off"
                    autoFocus={autoFocus}
                    containerClassName="flex-1"
                    maxLength={512}
                />
                <BlockButton type="submit" size="sm" variant="primary" title={copy.save} loading={save.isPending} disabled={!key.trim()} />
            </div>
            {error ? (
                <p id={resultId} role="alert" className="text-sm font-semibold text-danger-ink">
                    {error}
                </p>
            ) : (
                <p id={resultId} className="text-sm text-muted" aria-live="polite">
                    {save.isPending ? t('onboarding.nexus.checking') : copy.hint}
                </p>
            )}
            {variant === 'settings' ? (
                <div>
                    <Button variant="link" size="sm" iconRight={ExternalLinkIcon} onClick={() => void openExternal(NEXUS_API_KEYS_URL)} title={t('common.opensInBrowser')}>
                        {t('settings.nexus.getKey')}
                    </Button>
                </div>
            ) : null}
        </form>
    );
}
