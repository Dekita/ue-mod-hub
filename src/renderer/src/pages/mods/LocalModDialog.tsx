import { FolderOpen } from 'lucide-react';
import type { InstalledMod, ManagedGame } from '@shared/types';
import { Badge, Button, Dialog } from '@/components/ui';
import { PlainText } from '@/components/safe';
import { ModArt } from '@/components/mods/ModArt';
import { revealTargetFor, targetDescription, targetLabel } from '@/components/mods/targets';
import { useCommandMutation } from '@/data';
import { formatDateTime } from '@/lib/format';
import { useI18n } from '@/i18n';

/** Details of an installed mod that has no Nexus page (installed from a file). */
export function LocalModDialog({ game, mod, onClose }: { game: ManagedGame; mod: InstalledMod | null; onClose: () => void }) {
    const { t, locale } = useI18n();
    const reveal = useCommandMutation('app.reveal');
    if (!mod) return null;
    return (
        <Dialog
            open
            onOpenChange={(open) => (open ? undefined : onClose())}
            size="lg"
            title={<PlainText text={mod.name} />}
            description={
                <span className="flex flex-wrap items-center gap-2">
                    <Badge>{t('mods.details.localTitle')}</Badge>
                    {mod.version ? <span className="tabular">v{mod.version}</span> : null}
                    {!mod.enabled ? <Badge>{t('mods.row.disabled')}</Badge> : null}
                </span>
            }
            footer={
                <>
                    <Button icon={FolderOpen} onClick={() => reveal.mutate({ target: revealTargetFor(game.id, mod.target) })}>
                        {t('mods.row.reveal')}
                    </Button>
                    <Button variant="primary" onClick={onClose}>
                        {t('common.close')}
                    </Button>
                </>
            }
        >
            <div className="flex flex-col gap-4">
                <div className="flex gap-4">
                    <ModArt url={mod.pictureUrl} className="h-16 w-28 shrink-0 rounded-lg border border-line" />
                    <dl className="grid min-w-0 flex-1 grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
                        <dt className="text-fg-muted">{t('mods.row.location')}</dt>
                        <dd className="min-w-0">
                            <span className="font-medium">{targetLabel(t, mod.target)}</span>
                            <span className="block text-xs text-fg-muted">{targetDescription(t, mod.target)}</span>
                        </dd>
                        <dt className="text-fg-muted">{t('mods.details.archive')}</dt>
                        <dd className="min-w-0">
                            <PlainText text={mod.archiveName} className="selectable font-mono text-xs" />
                            {!mod.archiveAvailable ? (
                                <Badge tone="warning" className="ml-2">
                                    {t('mods.row.archiveMissing')}
                                </Badge>
                            ) : null}
                        </dd>
                        <dt className="text-fg-muted">{t('mods.details.installedOn')}</dt>
                        <dd>{formatDateTime(mod.installedAt, locale)}</dd>
                    </dl>
                </div>
                {!mod.archiveAvailable ? <p className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-fg-muted">{t('mods.row.archiveMissingHint')}</p> : null}
                <div>
                    <h3 className="mb-1.5 text-sm font-medium">
                        {t('mods.details.localFiles')} <span className="text-fg-subtle tabular">{mod.files.length}</span>
                    </h3>
                    <ul className="selectable max-h-60 overflow-y-auto rounded-lg border border-line bg-surface-0/60 px-3 py-2 font-mono text-xs text-fg-muted">
                        {mod.files.map((file) => (
                            <li key={file} className="truncate py-0.5" title={file}>
                                <PlainText text={file} />
                            </li>
                        ))}
                    </ul>
                </div>
            </div>
        </Dialog>
    );
}
