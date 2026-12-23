/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/mods/LocalInstallDialog.tsx
* 
* Shows a dialog for installing a local archive with a picker for the install target location.
* 
*/
import { useState } from 'react';
import type { InstallTarget, ManagedGame } from '@shared/types';
import { BlockButton, Checkbox, Dialog, ErrorState, Facts, Field, Input, Skeleton, Spinner } from '@/components/ui';
import { PlainText } from '@/components/safe';
import { useCommandMutation, useCommandQuery, useSettings } from '@/data';
import { formatBytes } from '@/lib/format';
import { useI18n } from '@/i18n';
import { toastJobStarted } from '@/components/shell/activity-toast';
import { archiveTotals } from './archive-tree';
import { ArchiveContents } from './ArchiveContents';
import { MissingRequirements } from './MissingRequirements';
import { TargetPicker } from './TargetPicker';
import { installTargetsFor, targetLabel } from './targets';
import type { ResolvedTarget } from './targets';

export interface LocalInstallDialogProps {
    game: ManagedGame;
    /** Archive the user picked or dropped; null closes the dialog. */
    archivePath: string | null;
    onClose: () => void;
}

export function LocalInstallDialog({ game, archivePath, onClose }: LocalInstallDialogProps) {
    if (!archivePath) return null;
    return <LocalInstallView key={archivePath} game={game} archivePath={archivePath} onClose={onClose} />;
}

function LocalInstallView({ game, archivePath, onClose }: { game: ManagedGame; archivePath: string; onClose: () => void }) {
    const { t, locale } = useI18n();
    const [target, setTarget] = useState<InstallTarget>('auto');
    const [choosing, setChoosing] = useState(false);
    const [name, setName] = useState<string | null>(null);
    const skipDefault = useSettings().data?.installs.skipManaged ?? true;
    const [skipManaged, setSkipManaged] = useState<boolean | null>(null);
    const skip = skipManaged ?? skipDefault;
    const preview = useCommandQuery(
        'mods.previewLocal',
        { gameId: game.id, archivePath, target: target === 'auto' ? undefined : target },
        { placeholderData: (previous) => previous, retry: false, staleTime: 0 },
    );
    const install = useCommandMutation('mods.installLocal', {
        onSuccess: (_ref, args) => {
            toastJobStarted(t, t('mods.local.started', { name: args.name ?? fileName(archivePath) }));
            onClose();
        },
    });

    const data = preview.data;
    const effectiveName = name ?? data?.suggestedName ?? '';
    const totals = data ? archiveTotals(data.entries) : null;
    const installable = totals ? totals.files - (data?.skipped.length ?? 0) : 0;
    const nameInvalid = name !== null && name.trim().length === 0;
    const shownTarget: ResolvedTarget | null = data ? (target === 'auto' ? data.suggestedTarget : target) : null;

    const onInstall = () =>
        install.mutate({
            gameId: game.id,
            archivePath,
            name: effectiveName.trim().slice(0, 120) || undefined,
            target: target === 'auto' ? undefined : target,
            // Asked here (the dialog lists the files), so the install does not ask again.
            overwriteManaged: !skip,
        });

    return (
        <Dialog
            // Mounted only while open (LocalInstallDialog renders nothing without a path): closing unmounts it.
            open
            onOpenChange={(next) => (next ? undefined : onClose())}
            dismissible={!install.isPending}
            size="lg"
            title={t('mods.local.title')}
            description={
                <Facts
                    parts={[
                        <PlainText key="file" text={fileName(archivePath)} className="font-bold text-text" />,
                        totals ? t('mods.local.entries', { count: totals.files, size: formatBytes(totals.bytes, locale) }) : t('mods.local.description'),
                        data?.skipped.length ? { em: t('mods.local.skipped', { count: data.skipped.length }) } : null,
                    ]}
                />
            }
            footer={
                <>
                    <BlockButton size="md" title={t('common.cancel')} onClick={onClose} disabled={install.isPending} />
                    <BlockButton
                        size="md"
                        variant="accent"
                        title={t('mods.local.install')}
                        subtitle={shownTarget ? t('mods.local.installSub', { target: targetLabel(t, shownTarget) }) : t('mods.local.reading')}
                        loading={install.isPending}
                        disabled={!data || preview.isError || preview.isFetching || installable <= 0 || nameInvalid}
                        onClick={onInstall}
                    />
                </>
            }
        >
            <div className="flex flex-col gap-5">
                <p className="-mb-2 truncate text-sm text-muted">
                    <span className="sr-only">{t('mods.local.archive')}: </span>
                    <PlainText text={archivePath} className="selectable font-mono text-[0.8125rem]" />
                </p>
                {preview.isError && !data ? (
                    <ErrorState size="sm" title={t('mods.local.previewFailed')} error={preview.error} onRetry={() => void preview.refetch()} retrying={preview.isFetching} />
                ) : !data ? (
                    <div className="flex flex-col gap-3" aria-busy>
                        <p className="flex items-center gap-2 text-muted">
                            <Spinner size="sm" />
                            {t('mods.local.reading')}
                        </p>
                        <Skeleton className="h-11 rounded-lg" />
                        <Skeleton className="h-16 rounded-lg" />
                        <Skeleton className="h-32 rounded-lg" />
                    </div>
                ) : (
                    <>
                        <Field label={t('mods.local.name')} error={nameInvalid ? t('mods.local.nameRequired') : undefined}>
                            {(props) => <Input {...props} value={effectiveName} maxLength={120} onChange={(e) => setName(e.target.value)} disabled={install.isPending} />}
                        </Field>

                        <MissingRequirements needs={data.needs} />

                        {data.managed.length > 0 ? (
                            <div className="flex flex-col gap-2 rounded-lg border-3 border-warning-ink/60 px-3.5 py-3" data-managed-files>
                                <p className="font-bold text-warning-ink">
                                    {t('mods.local.managedTitle', { count: data.managed.length, owners: [...new Set(data.managed.map((f) => f.owner))].join(', ') })}
                                </p>
                                <ul className="flex max-h-28 flex-col gap-0.5 overflow-y-auto font-mono text-[0.8125rem] text-muted">
                                    {data.managed.map((f) => (
                                        <li key={f.dest} className="truncate">
                                            <PlainText text={`${f.dest}  (${f.owner})`} />
                                        </li>
                                    ))}
                                </ul>
                                <label className="flex cursor-pointer items-start gap-3 pt-1">
                                    <Checkbox checked={skip} onCheckedChange={(v) => setSkipManaged(v === true)} className="mt-0.5" disabled={install.isPending} />
                                    <span>
                                        <span className="block font-bold text-heading">{t('mods.local.skipManaged')}</span>
                                        <span className="block text-sm text-muted">{t(skip ? 'mods.local.skipManagedOn' : 'mods.local.skipManagedOff')}</span>
                                    </span>
                                </label>
                            </div>
                        ) : null}

                        <TargetPicker
                            value={target}
                            resolved={data.suggestedTarget}
                            targets={installTargetsFor(game.modloaders.map((m) => m.kind))}
                            choosing={choosing}
                            onChoosingChange={setChoosing}
                            onChange={setTarget}
                            busy={preview.isFetching}
                            disabled={install.isPending}
                        />

                        <ArchiveContents preview={data} />
                    </>
                )}
            </div>
        </Dialog>
    );
}

function fileName(path: string): string {
    return path.split(/[\\/]/).pop() ?? path;
}
