import { LogOut, PlugZap } from 'lucide-react';
import { Button, Card, CardBody, CardHeader, ErrorState, Skeleton, confirm } from '@/components/ui';
import { NexusAccount } from '@/components/nexus/NexusAccount';
import { NexusKeyForm } from '@/components/nexus/NexusKeyForm';
import { useCommandMutation, useNexusState } from '@/data';
import { useT } from '@/i18n';

export function NexusSection() {
    const t = useT();
    const nexus = useNexusState();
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

    if (nexus.isLoading) return <Skeleton className="h-56 rounded-xl" />;
    if (nexus.isError) return <ErrorState error={nexus.error} onRetry={() => void nexus.refetch()} />;
    const state = nexus.data;

    return (
        <div className="flex flex-col gap-4">
            <Card>
                <CardHeader
                    title={t('settings.nexus.title')}
                    description={t('settings.nexus.description')}
                    actions={
                        state?.hasKey ? (
                            <Button size="sm" variant="ghost" icon={LogOut} onClick={() => void onClear()} loading={clear.isPending}>
                                {t('settings.nexus.clear')}
                            </Button>
                        ) : null
                    }
                />
                <CardBody>
                    {state?.account ? (
                        <NexusAccount state={state} />
                    ) : (
                        <div className="flex items-start gap-3 rounded-lg border border-line bg-surface-0/40 p-3">
                            <PlugZap className="mt-0.5 size-5 shrink-0 text-fg-subtle" aria-hidden />
                            <div>
                                <p className="text-sm font-medium">{t('settings.nexus.notConnected')}</p>
                                <p className="text-xs text-fg-muted">{t('settings.nexus.notConnectedHint')}</p>
                            </div>
                        </div>
                    )}
                </CardBody>
            </Card>
            <Card>
                <CardBody className="pt-4">
                    <NexusKeyForm replacing={state?.hasKey} />
                </CardBody>
            </Card>
            <p className="text-xs text-fg-muted">{t('onboarding.nexus.privacy')}</p>
        </div>
    );
}
