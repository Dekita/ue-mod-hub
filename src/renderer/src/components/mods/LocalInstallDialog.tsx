import { useMemo, useState } from 'react';
import { RadioGroup } from 'radix-ui';
import { AlertTriangle, File, FileArchive, Folder, FolderInput, Package } from 'lucide-react';
import type { InstallTarget, LocalArchivePreview, ManagedGame } from '@shared/types';
import { Badge, Button, Dialog, ErrorState, Field, Input, Skeleton, Spinner, toast } from '@/components/ui';
import { PlainText } from '@/components/safe';
import { useCommandMutation, useCommandQuery, useUiStore } from '@/data';
import { cn } from '@/lib/cn';
import { formatBytes } from '@/lib/format';
import { useI18n } from '@/i18n';
import { archiveRows, archiveTotals } from './archive-tree';
import { INSTALL_TARGETS, targetDescription, targetLabel, targetPathHint } from './targets';
import type { ResolvedTarget } from './targets';

const MAX_ROWS = 400;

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
    const { t } = useI18n();
    const [open, setOpen] = useState(true);
    const [target, setTarget] = useState<InstallTarget>('auto');
    const [choosing, setChoosing] = useState(false);
    const [name, setName] = useState<string | null>(null);
    const preview = useCommandQuery(
        'mods.previewLocal',
        { gameId: game.id, archivePath, target: target === 'auto' ? undefined : target },
        { placeholderData: (previous) => previous, retry: false, staleTime: 0 },
    );
    const install = useCommandMutation('mods.installLocal', {
        onSuccess: (_ref, args) => {
            toast.info(t('mods.local.started', { name: args.name ?? fileName(archivePath) }), {
                action: { label: t('activity.open'), onClick: () => useUiStore.getState().setActivityOpen(true) },
            });
            close();
        },
    });

    function close() {
        setOpen(false);
        onClose();
    }

    const data = preview.data;
    const effectiveName = name ?? data?.suggestedName ?? '';
    const totals = data ? archiveTotals(data.entries) : null;
    const installable = totals ? totals.files - (data?.skipped.length ?? 0) : 0;
    const nameInvalid = name !== null && name.trim().length === 0;

    const onInstall = () =>
        install.mutate({
            gameId: game.id,
            archivePath,
            name: effectiveName.trim().slice(0, 120) || undefined,
            target: target === 'auto' ? undefined : target,
        });

    return (
        <Dialog
            open={open}
            onOpenChange={(next) => (next ? undefined : close())}
            dismissible={!install.isPending}
            size="lg"
            title={t('mods.local.title')}
            description={t('mods.local.description')}
            footer={
                <>
                    <Button variant="ghost" onClick={close} disabled={install.isPending}>
                        {t('common.cancel')}
                    </Button>
                    <Button
                        variant="primary"
                        icon={Package}
                        loading={install.isPending}
                        disabled={!data || preview.isError || preview.isFetching || installable <= 0 || nameInvalid}
                        onClick={onInstall}
                    >
                        {t('mods.local.install')}
                    </Button>
                </>
            }
        >
            <div className="flex flex-col gap-4">
                <div className="flex items-center gap-2.5 rounded-lg border border-line bg-surface-2/60 px-3 py-2">
                    <FileArchive className="size-4 shrink-0 text-fg-subtle" aria-hidden />
                    <span className="sr-only">{t('mods.local.archive')}</span>
                    <PlainText text={archivePath} className="selectable min-w-0 flex-1 truncate font-mono text-xs text-fg-muted" />
                </div>

                {preview.isError && !data ? (
                    <ErrorState size="sm" title={t('mods.local.previewFailed')} error={preview.error} onRetry={() => void preview.refetch()} retrying={preview.isFetching} />
                ) : !data ? (
                    <div className="flex flex-col gap-3" aria-busy>
                        <p className="flex items-center gap-2 text-sm text-fg-muted">
                            <Spinner size="sm" />
                            {t('mods.local.reading')}
                        </p>
                        <Skeleton className="h-8 rounded-md" />
                        <Skeleton className="h-16 rounded-lg" />
                        <Skeleton className="h-32 rounded-lg" />
                    </div>
                ) : (
                    <>
                        <Field label={t('mods.local.name')} error={nameInvalid ? t('mods.local.nameRequired') : undefined}>
                            {(props) => (
                                <Input {...props} value={effectiveName} maxLength={120} onChange={(e) => setName(e.target.value)} disabled={install.isPending} />
                            )}
                        </Field>

                        <TargetPicker
                            value={target}
                            resolved={data.suggestedTarget}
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

export interface TargetPickerProps {
    value: InstallTarget;
    /** What the current choice resolves to (from the preview). */
    resolved: ResolvedTarget;
    choosing: boolean;
    onChoosingChange: (choosing: boolean) => void;
    onChange: (target: InstallTarget) => void;
    busy?: boolean;
    disabled?: boolean;
}

/** Shows where the archive goes; "Choose location" opens every target with a one-line explanation. */
export function TargetPicker({ value, resolved, choosing, onChoosingChange, onChange, busy, disabled }: TargetPickerProps) {
    const { t } = useI18n();
    const shown: ResolvedTarget = value === 'auto' ? resolved : value;
    return (
        <div className="flex flex-col gap-2" data-testid="target-picker">
            <div className="flex items-center justify-between gap-3">
                <span id="target-label" className="text-sm font-medium text-fg">
                    {t('mods.local.target')}
                </span>
                {busy ? <Spinner size="xs" className="text-fg-subtle" /> : null}
            </div>
            {!choosing ? (
                <div className="flex items-center gap-3 rounded-lg border border-line bg-surface-2/60 px-3 py-2.5">
                    <FolderInput className="size-4 shrink-0 text-primary-ink" aria-hidden />
                    <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-fg" data-testid="target-current">
                            {value === 'auto' ? t('mods.local.autoResolves', { target: targetLabel(t, resolved) }) : targetLabel(t, value)}
                        </p>
                        <p className="truncate text-xs text-fg-muted">
                            {targetDescription(t, shown)}
                            {targetPathHint(shown) ? <span className="ml-1.5 font-mono text-2xs text-fg-subtle">{targetPathHint(shown)}</span> : null}
                        </p>
                    </div>
                    <Button size="sm" onClick={() => onChoosingChange(true)} disabled={disabled}>
                        {t('mods.local.change')}
                    </Button>
                </div>
            ) : (
                <RadioGroup.Root
                    value={value}
                    onValueChange={(v) => onChange(v as InstallTarget)}
                    aria-labelledby="target-label"
                    disabled={disabled}
                    className="grid grid-cols-2 gap-1.5 max-[700px]:grid-cols-1"
                >
                    {INSTALL_TARGETS.map((target) => {
                        const hint = target === 'auto' ? targetLabel(t, resolved) : targetPathHint(target);
                        return (
                            <RadioGroup.Item
                                key={target}
                                value={target}
                                className={cn(
                                    'flex items-start gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors',
                                    'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus',
                                    'data-[state=checked]:border-primary data-[state=checked]:bg-primary/10',
                                    'border-line bg-surface-2/50 hover:border-line-strong',
                                    target === 'auto' && 'col-span-full',
                                )}
                            >
                                <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border border-line-strong" aria-hidden>
                                    <RadioGroup.Indicator className="size-2 rounded-full bg-primary-ink" />
                                </span>
                                <span className="min-w-0 flex-1">
                                    <span className="flex items-baseline gap-2">
                                        <span className="text-sm font-medium text-fg">{targetLabel(t, target)}</span>
                                        {target === 'auto' ? <span className="text-xs text-primary-ink">→ {hint}</span> : null}
                                    </span>
                                    <span className="block text-xs text-fg-muted">{targetDescription(t, target)}</span>
                                    {target !== 'auto' && hint ? <span className="block truncate font-mono text-2xs text-fg-subtle">{hint}</span> : null}
                                </span>
                            </RadioGroup.Item>
                        );
                    })}
                </RadioGroup.Root>
            )}
            {choosing ? (
                <div className="flex justify-end">
                    <Button size="sm" variant="ghost" onClick={() => onChoosingChange(false)}>
                        {t('common.done')}
                    </Button>
                </div>
            ) : null}
        </div>
    );
}

/** Folder tree of the archive with skipped files marked and their reasons listed. */
export function ArchiveContents({ preview }: { preview: LocalArchivePreview }) {
    const { t, locale } = useI18n();
    const rows = useMemo(() => archiveRows(preview.entries, preview.skipped), [preview.entries, preview.skipped]);
    const totals = archiveTotals(preview.entries);
    const visible = rows.slice(0, MAX_ROWS);
    const installable = totals.files - preview.skipped.length;
    return (
        <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-3">
                <span className="text-sm font-medium text-fg">{t('mods.local.contents')}</span>
                <span className="text-xs text-fg-muted tabular">{t('mods.local.entries', { count: totals.files, size: formatBytes(totals.bytes, locale) })}</span>
            </div>
            <ul className="selectable max-h-56 overflow-y-auto rounded-lg border border-line bg-surface-0/60 py-1 font-mono text-xs" data-testid="archive-tree" aria-label={t('mods.local.contents')}>
                {visible.map((row) => (
                    <li
                        key={row.path}
                        className={cn('flex items-center gap-1.5 py-0.5 pr-3', row.skipped ? 'text-warning-ink' : row.isDirectory ? 'text-fg' : 'text-fg-muted')}
                        style={{ paddingLeft: 12 + row.depth * 16 }}
                        data-skipped={row.skipped ? 'true' : undefined}
                    >
                        {row.isDirectory ? <Folder className="size-3.5 shrink-0 text-fg-subtle" aria-hidden /> : <File className="size-3.5 shrink-0 text-fg-subtle" aria-hidden />}
                        <PlainText text={row.name} className={cn('min-w-0 truncate', row.skipped && 'line-through decoration-warning/60')} />
                        {row.skipped ? <Badge tone="warning">{t('mods.local.skippedBadge')}</Badge> : null}
                        {!row.isDirectory ? <span className="ml-auto shrink-0 pl-3 text-fg-subtle tabular">{formatBytes(row.sizeBytes, locale)}</span> : null}
                    </li>
                ))}
                {rows.length > MAX_ROWS ? <li className="px-3 py-1 text-fg-subtle">{t('mods.local.more', { count: rows.length - MAX_ROWS })}</li> : null}
            </ul>
            {preview.skipped.length ? (
                <div className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2" data-testid="skipped">
                    <p className="flex items-center gap-2 text-sm font-medium text-warning-ink">
                        <AlertTriangle className="size-4 shrink-0" aria-hidden />
                        {t('mods.local.skipped', { count: preview.skipped.length })}
                    </p>
                    <ul className="mt-1 flex flex-col gap-0.5 text-xs">
                        {preview.skipped.slice(0, 50).map((s) => (
                            <li key={s.path} className="flex gap-2">
                                <PlainText text={s.path} className="selectable min-w-0 truncate font-mono text-fg" />
                                <span className="shrink-0 text-fg-muted">·</span>
                                <PlainText text={s.reason} className="min-w-0 text-fg-muted" />
                            </li>
                        ))}
                        {preview.skipped.length > 50 ? <li className="text-fg-subtle">{t('mods.local.more', { count: preview.skipped.length - 50 })}</li> : null}
                    </ul>
                </div>
            ) : null}
            {installable <= 0 ? (
                <p role="alert" className="text-sm font-medium text-danger-ink">
                    {t('mods.local.nothingToInstall')}
                </p>
            ) : null}
        </div>
    );
}
