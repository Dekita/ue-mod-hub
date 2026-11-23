import { useState } from 'react';
import { ClipboardCopy, Eye, FileDown, FolderOpen, Share2, Upload } from 'lucide-react';
import type { ManagedGame, ModListPlan } from '@shared/types';
import { Button, Card, CardBody, CardFooter, CardHeader, Field, Textarea, toast } from '@/components/ui';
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
        <div className="grid grid-cols-2 gap-4 max-[1100px]:grid-cols-1">
            <Card className="flex flex-col">
                <CardHeader icon={<Share2 className="size-5" />} title={t('mods.lists.exportTitle')} description={t('mods.lists.exportDesc')} />
                <CardBody className="flex-1">
                    <p className="text-sm font-medium text-fg">{t('mods.lists.exportCount', { count: nexusCount })}</p>
                    {localCount ? <p className="mt-1 text-xs text-fg-muted">{t('mods.lists.localNote', { count: localCount })}</p> : null}
                </CardBody>
                <CardFooter>
                    <Button icon={FileDown} onClick={() => save.mutate({ gameId: game.id })} loading={save.isPending} disabled={nexusCount === 0}>
                        {t('mods.lists.save')}
                    </Button>
                    <Button variant="primary" icon={ClipboardCopy} onClick={() => exportList.mutate({ gameId: game.id })} loading={exportList.isPending} disabled={nexusCount === 0}>
                        {t('mods.lists.copy')}
                    </Button>
                </CardFooter>
            </Card>

            <Card className="flex flex-col">
                <CardHeader icon={<Upload className="size-5" />} title={t('mods.lists.importTitle')} description={t('mods.lists.importDesc')} />
                <CardBody className="flex-1">
                    <Field label={t('mods.lists.paste')}>
                        {(props) => (
                            <Textarea
                                {...props}
                                rows={6}
                                value={text}
                                onChange={(e) => setText(e.target.value)}
                                placeholder={t('mods.lists.pastePlaceholder')}
                                spellCheck={false}
                                className="font-mono text-xs"
                                maxLength={2_000_000}
                            />
                        )}
                    </Field>
                </CardBody>
                <CardFooter>
                    <Button icon={FolderOpen} onClick={() => planFromFile.mutate({ gameId: game.id, source: { kind: 'file' } })} loading={planFromFile.isPending} disabled={busy}>
                        {t('mods.lists.openFile')}
                    </Button>
                    <Button
                        variant="primary"
                        icon={Eye}
                        onClick={() => planFromText.mutate({ gameId: game.id, source: { kind: 'json', json: text.trim() } })}
                        loading={planFromText.isPending}
                        disabled={busy || text.trim().length === 0}
                    >
                        {t('mods.lists.preview')}
                    </Button>
                </CardFooter>
            </Card>

            <PlanDialog plan={plan} open={planOpen} onOpenChange={setPlanOpen} />
        </div>
    );
}
