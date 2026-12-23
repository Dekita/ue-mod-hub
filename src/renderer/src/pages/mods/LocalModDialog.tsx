/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/mods/LocalModDialog.tsx
* 
* Shows details and management actions of an installed mod that has no Nexus page.
* 
*/
import type { InstalledMod, ManagedGame } from '@shared/types';
import { BlockButton, Dialog, Facts, FrameBox, Inset } from '@/components/ui';
import { PlainText } from '@/components/safe';
import { ManageInstalled } from '@/components/mods/ManageInstalled';
import { ModArt } from '@/components/mods/ModArt';
import { targetDescription, targetLabel } from '@/components/mods/targets';
import { formatDateTime } from '@/lib/format';
import { useI18n } from '@/i18n';

/** Details of an installed mod that has no Nexus page (installed from a file), with its Manage blocks. */
export function LocalModDialog({ game, mod, onClose }: { game: ManagedGame; mod: InstalledMod | null; onClose: () => void }) {
    const { t, locale } = useI18n();
    if (!mod) return null;
    return (
        <Dialog
            open
            onOpenChange={(open) => (open ? undefined : onClose())}
            size="lg"
            className="max-h-[min(880px,100%)]"
            title={<PlainText text={mod.name} lines={2} />}
            description={
                <Facts
                    parts={[
                        t('mods.details.localTitle'),
                        mod.version ? t('mods.details.version', { version: mod.version }) : null,
                        mod.enabled ? null : { em: t('mods.card.off') },
                        t('mods.details.installedOnDate', { date: formatDateTime(mod.installedAt, locale) }),
                    ]}
                />
            }
            media={
                mod.pictureUrl ? (
                    <FrameBox className="h-[clamp(80px,22vh,220px)]">
                        <ModArt url={mod.pictureUrl} muted={!mod.enabled} className="size-full" />
                    </FrameBox>
                ) : undefined
            }
            footer={<BlockButton size="sm" title={t('common.close')} onClick={onClose} />}
            bodyClassName="flex flex-col gap-5"
        >
            <section className="flex flex-col gap-1">
                <p>
                    <span className="font-bold text-heading">{targetLabel(t, mod.target)}</span>
                    <span className="text-muted"> · {targetDescription(t, mod.target)}</span>
                </p>
                <p className="text-sm text-muted">
                    {t('mods.details.archive')}: <PlainText text={mod.archiveName} className="selectable font-mono text-[0.8125rem]" />
                    {!mod.archiveAvailable ? <span className="font-bold text-warning-ink"> · {t('mods.row.archiveMissing')}</span> : null}
                </p>
            </section>

            <ManageInstalled gameId={game.id} mod={mod} onUninstalled={onClose} />

            <section className="flex flex-col gap-2">
                <h3 className="umh-h3 text-heading">
                    {t('mods.details.localFiles')} <span className="font-normal text-muted tabular">· {mod.files.length}</span>
                </h3>
                <Inset asChild>
                    <ul className="selectable max-h-56 overflow-y-auto px-3.5 py-2 font-mono text-[0.8125rem] text-muted">
                        {mod.files.map((file) => (
                            <li key={file} className="truncate py-0.5" title={file}>
                                <PlainText text={file} />
                            </li>
                        ))}
                    </ul>
                </Inset>
            </section>
        </Dialog>
    );
}
