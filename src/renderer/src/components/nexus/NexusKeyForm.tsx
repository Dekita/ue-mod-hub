import { useState } from 'react';
import type { FormEvent } from 'react';
import { ExternalLink as ExternalIcon } from 'lucide-react';
import { BlockButton, Button, Input } from '@/components/ui';
import { openExternal } from '@/components/safe';
import { useCommandMutation } from '@/data';
import { errorMessage } from '@/lib/api';
import { useT } from '@/i18n';

export const NEXUS_API_KEYS_URL = 'https://next.nexusmods.com/settings/api-keys';

/**
 * Write-only API key form: the key is sent to main and the field is cleared; the app never shows
 * a stored key again.
 */
export function NexusKeyForm({ onSaved, autoFocus, replacing }: { onSaved?: () => void; autoFocus?: boolean; replacing?: boolean }) {
    const t = useT();
    const [key, setKey] = useState('');
    const [error, setError] = useState<string | null>(null);
    const save = useCommandMutation('nexus.setApiKey', {
        errorToast: false,
        successToast: t('settings.nexus.saved'),
        onSuccess: () => {
            setKey('');
            setError(null);
            onSaved?.();
        },
        onError: (e) => setError(errorMessage(e)),
    });

    const submit = (event: FormEvent) => {
        event.preventDefault();
        const value = key.trim();
        if (value.length < 8) {
            setError(t('settings.nexus.tooShort'));
            return;
        }
        save.mutate({ key: value });
    };

    return (
        <form onSubmit={submit} className="flex flex-col gap-2" autoComplete="off">
            <label htmlFor="nexus-api-key" className="text-base font-bold text-heading">
                {t('settings.nexus.keyLabel')}
            </label>
            <div className="flex gap-3">
                <Input
                    id="nexus-api-key"
                    type="password"
                    value={key}
                    onChange={(e) => {
                        setKey(e.target.value);
                        setError(null);
                    }}
                    placeholder={t('settings.nexus.keyPlaceholder')}
                    invalid={!!error}
                    aria-describedby="nexus-api-key-help"
                    spellCheck={false}
                    autoComplete="off"
                    autoFocus={autoFocus}
                    containerClassName="flex-1"
                    maxLength={512}
                />
                <BlockButton type="submit" size="sm" variant="primary" title={replacing ? t('settings.nexus.replace') : t('settings.nexus.save')} loading={save.isPending} disabled={!key.trim()} />
            </div>
            <p id="nexus-api-key-help" className={error ? 'text-sm font-semibold text-danger-ink' : 'text-sm text-muted'} role={error ? 'alert' : undefined}>
                {error ?? t('settings.nexus.keyHint')}
            </p>
            <div>
                <Button variant="link" size="sm" iconRight={ExternalIcon} onClick={() => void openExternal(NEXUS_API_KEYS_URL)} title={t('common.opensInBrowser')}>
                    {t('settings.nexus.getKey')}
                </Button>
            </div>
        </form>
    );
}
