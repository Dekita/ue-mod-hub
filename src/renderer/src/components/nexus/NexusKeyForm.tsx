import { useState } from 'react';
import type { FormEvent } from 'react';
import { ExternalLink as ExternalIcon, KeyRound } from 'lucide-react';
import { Button, Input } from '@/components/ui';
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
        <form onSubmit={submit} className="flex flex-col gap-1.5" autoComplete="off">
            <label htmlFor="nexus-api-key" className="text-sm font-medium">
                {t('settings.nexus.keyLabel')}
            </label>
            <div className="flex gap-2">
                <Input
                    id="nexus-api-key"
                    type="password"
                    icon={KeyRound}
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
                <Button type="submit" variant="primary" loading={save.isPending} disabled={!key.trim()}>
                    {replacing ? t('settings.nexus.replace') : t('settings.nexus.save')}
                </Button>
            </div>
            <p id="nexus-api-key-help" className={error ? 'text-xs text-danger-ink' : 'text-xs text-fg-muted'} role={error ? 'alert' : undefined}>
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
