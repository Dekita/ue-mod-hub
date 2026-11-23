import { useState } from 'react';
import type { ManagedGame, ModListPlan } from '@shared/types';
import { BlockButton, Facts, Field, Heading, Panel, Textarea, toast } from '@/components/ui';
import { PlanDialog } from '@/components/mods/PlanDialog';
import { useCommandMutation, useCommandQuery } from '@/data';
import { useT } from '@/i18n';

/** Export the installed Nexus mods as a list; import a list (pasted or from a file) through a reviewed plan. */
export function ListsView({ game }: { game: ManagedGame }) {
    const t = useT();
    const mods = useCommandQuery('mods.list', { gameId: game.id }).data ?? [];
    const nexusCount = mods.filter((m) => m.nexus).length;
    const localCount = mods.length - nexusCount;
    const [text, setText] = useState('');
    const [plan, setPlan] = useState<ModListPlan | null>(null);
    const [planOpen, setPlanOpen] = useState(false);

    const exportList = useCommandMutation('mods.exportList', {
        onSuccess: async ({ json }) => {
            try {
                await navigator.clipboard.writeText(json);
                toast.success(t('mods.lists.copied'));
            } catch {
                toast.error(t('common.copyFailed'));
            }
        },
    });
    const save = useCommandMutation('mods.saveListToFile', { successToast: (saved) => (saved ? t('mods.lists.saved') : null) });
    const showPlan = (next: ModListPlan | null) => {
        if (!next) return;
        setPlan(next);
        setPlanOpen(true);
    };
    const planFromText = useCommandMutation('mods.planList', { onSuccess: showPlan });
    const planFromFile = useCommandMutation('mods.planList', { onSuccess: showPlan });
    const busy = planFromText.isPending || planFromFile.isPending;

    return (
        <div className="grid grid-cols-2 gap-[22px] max-[1100px]:grid-cols-1">
            <Panel className="flex flex-col gap-4 p-5">
                <div>
                    <Heading level={2}>{t('mods.lists.exportTitle')}</Heading>
                    <p className="mt-1 text-muted">{t('mods.lists.exportDesc')}</p>
                </div>
                <div className="flex-1">
                    <Facts
                        className="text-base"
                        parts={[nexusCount ? { em: t('mods.lists.exportCount', { count: nexusCount }) } : t('mods.lists.exportCount', { count: 0 }), localCount ? t('mods.lists.localNote', { count: localCount }) : null]}
                    />
                </div>
                <div className="grid grid-cols-2 gap-3">
                    <BlockButton size="sm" title={t('mods.lists.save')} subtitle={t('mods.lists.saveSub')} onClick={() => save.mutate({ gameId: game.id })} loading={save.isPending} disabled={nexusCount === 0} />
                    <BlockButton
                        size="sm"
                        variant="primary"
                        title={t('mods.lists.copy')}
                        subtitle={t('mods.lists.copySub')}
                        onClick={() => exportList.mutate({ gameId: game.id })}
                        loading={exportList.isPending}
                        disabled={nexusCount === 0}
                    />
                </div>
            </Panel>

            <Panel className="flex flex-col gap-4 p-5">
                <div>
                    <Heading level={2}>{t('mods.lists.importTitle')}</Heading>
                    <p className="mt-1 text-muted">{t('mods.lists.importDesc')}</p>
                </div>
                <Field label={t('mods.lists.paste')} className="flex-1">
                    {(props) => (
                        <Textarea
                            {...props}
                            rows={6}
                            value={text}
                            onChange={(e) => setText(e.target.value)}
                            placeholder={t('mods.lists.pastePlaceholder')}
                            spellCheck={false}
                            className="font-mono text-sm"
                            maxLength={2_000_000}
                        />
                    )}
                </Field>
                <div className="grid grid-cols-2 gap-3">
                    <BlockButton
                        size="sm"
                        title={t('mods.lists.openFile')}
                        subtitle={t('mods.lists.openFileSub')}
                        onClick={() => planFromFile.mutate({ gameId: game.id, source: { kind: 'file' } })}
                        loading={planFromFile.isPending}
                        disabled={busy}
                    />
                    <BlockButton
                        size="sm"
                        variant="primary"
                        title={t('mods.lists.preview')}
                        subtitle={t('mods.lists.previewSub')}
                        onClick={() => planFromText.mutate({ gameId: game.id, source: { kind: 'json', json: text.trim() } })}
                        loading={planFromText.isPending}
                        disabled={busy || text.trim().length === 0}
                    />
                </div>
            </Panel>

            <PlanDialog plan={plan} open={planOpen} onOpenChange={setPlanOpen} />
        </div>
    );
}
