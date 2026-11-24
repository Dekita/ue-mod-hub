import { useMemo, useState } from 'react';
import { RadioGroup } from 'radix-ui';
import type { InstallTarget, LocalArchivePreview, ManagedGame } from '@shared/types';
import { BlockButton, Dialog, ErrorState, Facts, Field, Input, Inset, Skeleton, Spinner, toast } from '@/components/ui';
import { PlainText } from '@/components/safe';
import { useCommandMutation, useCommandQuery, useUiStore } from '@/data';
import { cn } from '@/lib/cn';
import { formatBytes } from '@/lib/format';
import { useI18n } from '@/i18n';
import { archiveRows, archiveTotals } from './archive-tree';
import { INSTALL_TARGETS, installTargetsFor, targetDescription, targetLabel, targetPathHint } from './targets';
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
    const { t, locale } = useI18n();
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
    const shownTarget: ResolvedTarget | null = data ? (target === 'auto' ? data.suggestedTarget : target) : null;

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
                    <BlockButton size="sm" className="min-w-[150px]" title={t('common.cancel')} onClick={close} disabled={install.isPending} />
                    <BlockButton
                        size="sm"
                        variant="accent"
                        className="min-w-[220px]"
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

export interface TargetPickerProps {
    value: InstallTarget;
    /** What the current choice resolves to (from the preview). */
    resolved: ResolvedTarget;
    /** Targets to offer (default: all). The DNA folders only make sense when the game supports DNA. */
    targets?: readonly InstallTarget[];
    choosing: boolean;
    onChoosingChange: (choosing: boolean) => void;
    onChange: (target: InstallTarget) => void;
    busy?: boolean;
    disabled?: boolean;
}

/** Shows where the archive goes; "Choose location" opens every target with a one-line explanation. */
export function TargetPicker({ value, resolved, targets = INSTALL_TARGETS, choosing, onChoosingChange, onChange, busy, disabled }: TargetPickerProps) {
    const { t } = useI18n();
    const shown: ResolvedTarget = value === 'auto' ? resolved : value;
    return (
        <div className="flex flex-col gap-2" data-testid="target-picker">
            <div className="flex items-center justify-between gap-3">
                <span id="target-label" className="font-bold text-heading">
                    {t('mods.local.target')}
                </span>
                {busy ? <Spinner size="xs" className="text-muted" /> : null}
            </div>
            {!choosing ? (
                <Inset className="flex items-center gap-3 py-2 pr-2 pl-3.5">
                    <div className="min-w-0 flex-1">
                        <p className="font-bold text-heading" data-testid="target-current">
                            {value === 'auto' ? t('mods.local.autoResolves', { target: targetLabel(t, resolved) }) : targetLabel(t, value)}
                        </p>
                        <p className="truncate text-sm text-muted">
                            {targetDescription(t, shown)}
                            {targetPathHint(shown) ? <span className="ml-1.5 font-mono text-xs">{targetPathHint(shown)}</span> : null}
                        </p>
                    </div>
                    <BlockButton size="xs" title={t('mods.local.change')} onClick={() => onChoosingChange(true)} disabled={disabled} />
                </Inset>
            ) : (
                <RadioGroup.Root
                    value={value}
                    onValueChange={(v) => onChange(v as InstallTarget)}
                    aria-labelledby="target-label"
                    disabled={disabled}
                    className="grid grid-cols-2 gap-2 max-[700px]:grid-cols-1"
                >
                    {targets.map((target) => {
                        const hint = target === 'auto' ? targetLabel(t, resolved) : targetPathHint(target);
                        return (
                            <RadioGroup.Item
                                key={target}
                                value={target}
                                className={cn(
                                    'umh-inset flex items-start gap-2.5 px-3 py-2 text-left transition-colors duration-150',
                                    'hover:border-[color-mix(in_oklab,var(--c-edge),var(--c-muted)_25%)] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-acc-text',
                                    'data-[state=checked]:border-pri-hi data-[state=checked]:bg-pri data-[state=checked]:[&_span]:text-on-pri',
                                    target === 'auto' && 'col-span-full',
                                )}
                            >
                                <span className="mt-1 flex size-4 shrink-0 items-center justify-center rounded-full border-3 border-edge bg-edge2" aria-hidden>
                                    <RadioGroup.Indicator className="size-1.5 rounded-full bg-white" />
                                </span>
                                <span className="min-w-0 flex-1">
                                    <span className="flex items-baseline gap-2">
                                        <span className="font-bold text-heading">{targetLabel(t, target)}</span>
                                        {target === 'auto' ? <span className="text-sm text-acc-text">→ {hint}</span> : null}
                                    </span>
                                    <span className="block text-sm text-muted">{targetDescription(t, target)}</span>
                                    {target !== 'auto' && hint ? <span className="block truncate font-mono text-xs text-muted">{hint}</span> : null}
                                </span>
                            </RadioGroup.Item>
                        );
                    })}
                </RadioGroup.Root>
            )}
            {choosing ? (
                <div className="flex justify-end">
                    <BlockButton size="xs" title={t('common.done')} onClick={() => onChoosingChange(false)} />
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
            <div className="flex items-baseline justify-between gap-3">
                <span className="font-bold text-heading">{t('mods.local.contents')}</span>
                <span className="text-sm text-muted tabular">{t('mods.local.entries', { count: totals.files, size: formatBytes(totals.bytes, locale) })}</span>
            </div>
            <Inset asChild>
                <ul className="selectable max-h-56 overflow-y-auto py-1.5 font-mono text-[0.8125rem]" data-testid="archive-tree" aria-label={t('mods.local.contents')}>
                    {visible.map((row) => (
                        <li
                            key={row.path}
                            className={cn('flex items-center gap-1.5 py-0.5 pr-3.5', row.skipped ? 'text-warning-ink' : row.isDirectory ? 'font-bold text-heading' : 'text-muted')}
                            style={{ paddingLeft: 14 + row.depth * 18 }}
                            data-skipped={row.skipped ? 'true' : undefined}
                        >
                            <PlainText text={row.isDirectory ? `${row.name}/` : row.name} className={cn('min-w-0 truncate', row.skipped && 'line-through')} />
                            {row.skipped ? <span className="shrink-0 font-sans text-xs font-bold">{t('mods.local.skippedBadge')}</span> : null}
                            {!row.isDirectory ? <span className="ml-auto shrink-0 pl-3 tabular">{formatBytes(row.sizeBytes, locale)}</span> : null}
                        </li>
                    ))}
                    {rows.length > MAX_ROWS ? <li className="px-3.5 py-1 font-sans text-muted">{t('mods.local.more', { count: rows.length - MAX_ROWS })}</li> : null}
                </ul>
            </Inset>
            {preview.skipped.length ? (
                <div className="flex flex-col gap-1" data-testid="skipped">
                    <p className="font-bold text-warning-ink">{t('mods.local.skipped', { count: preview.skipped.length })}</p>
                    <ul className="flex flex-col gap-0.5 text-sm">
                        {preview.skipped.slice(0, 50).map((s) => (
                            <li key={s.path} className="flex gap-2">
                                <PlainText text={s.path} className="selectable min-w-0 truncate font-mono text-text" />
                                <span className="shrink-0 text-muted">·</span>
                                <PlainText text={s.reason} className="min-w-0 text-muted" />
                            </li>
                        ))}
                        {preview.skipped.length > 50 ? <li className="text-muted">{t('mods.local.more', { count: preview.skipped.length - 50 })}</li> : null}
                    </ul>
                </div>
            ) : null}
            {installable <= 0 ? (
                <p role="alert" className="font-bold text-danger-ink">
                    {t('mods.local.nothingToInstall')}
                </p>
            ) : null}
        </div>
    );
}
