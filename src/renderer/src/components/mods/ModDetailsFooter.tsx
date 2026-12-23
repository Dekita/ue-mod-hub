/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/mods/ModDetailsFooter.tsx
* 
* Footer of the Nexus mod details dialog with the main-file install block and the free-account note.
* 
*/
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { NexusFile } from '@shared/types';
import { BlockButton, BlockLink } from '@/components/ui';
import { openExternal } from '@/components/safe';
import { formatBytes } from '@/lib/format';
import { useI18n } from '@/i18n';
import type { InstallContext } from './install-context';
import { useNexusFileInstall } from './NexusInstallButton';

/** Explains the free-account flow: "Mod Manager Download" on nexusmods.com opens the nxm:// prompt here. */
function PremiumNote({ ctx, className }: { ctx: InstallContext; className?: string }) {
    const { t } = useI18n();
    return (
        <p className={className ?? 'text-sm text-muted'}>
            <span className="font-bold text-heading">{t('mods.install.premiumTitle')}</span> {t('mods.install.premiumBody')}
            {!ctx.nxmLinks ? (
                <>
                    {' '}
                    <span className="text-warning-ink">{t('mods.install.nxmOff')}</span>{' '}
                    <Link to="/settings/app" className="font-bold text-acc-text hover:underline">
                        {t('mods.install.nxmOffAction')}
                    </Link>
                </>
            ) : null}
        </p>
    );
}

/** Footer of the details dialog: the main-file install block and the "Open on Nexus" block. */
export function DetailsFooter({ ctx, modId, main, filesLoading, pageUrl }: { ctx: InstallContext; modId: number; main: NexusFile | null; filesLoading: boolean; pageUrl: string | null }) {
    const { t, locale } = useI18n();
    const state = useNexusFileInstall(ctx, modId, main?.fileId ?? null);
    const fileLine = main ? t('mods.details.mainFileSub', { file: main.name, version: main.version ? t('app.version', { version: main.version }) : '', size: formatBytes(main.sizeBytes, locale) }) : '';

    let accent: ReactNode;
    if (!ctx.hasKey) {
        accent = <BlockLink to="/settings/nexus" variant="accent" tooltip={t('tips.mods.connect')} title={t('mods.browse.connect')} subtitle={t('mods.browse.connectSub')} />;
    } else if (filesLoading) {
        accent = <BlockButton variant="accent" loading title={t('mods.details.installMain')} subtitle={t('mods.details.lookingForFiles')} />;
    } else if (!main || state.mode === 'none') {
        accent = <BlockButton variant="accent" disabled title={t('mods.details.installMain')} subtitle={t('mods.details.noMainFile')} />;
    } else if (state.mode === 'busy') {
        accent = <BlockButton variant="accent" loading title={<span className="tabular">{state.busyLabel}</span>} subtitle={fileLine} />;
    } else if (state.mode === 'browser') {
        accent = (
            <BlockButton
                variant="accent"
                tooltip={t('tips.mods.mmDownload')} title={t('mods.install.mmDownload')}
                subtitle={state.premiumFailed ? t('mods.install.premiumFailedSub') : t('mods.install.mmDownloadSub')}
                onClick={state.run}
            />
        );
    } else {
        // Installed vs main file is decided by file id (useNexusFileInstall), never by name or category.
        const update = main.version ? t('mods.row.updateTo', { version: main.version }) : t('mods.details.updateMain');
        const title = state.isInstalledFile ? t('mods.details.reinstallMain') : state.isOtherFileInstalled ? update : t('mods.details.installMain');
        accent = <BlockButton variant={state.isInstalledFile ? 'default' : 'accent'} tooltip={t('tips.mods.installFile')} title={title} subtitle={fileLine} onClick={state.run} />;
    }

    return (
        <div className="flex w-full flex-col gap-2.5">
            {ctx.hasKey && !ctx.isPremium && state.mode === 'browser' ? <PremiumNote ctx={ctx} className="px-2 text-sm text-muted" /> : null}
            <div className="grid grid-cols-[minmax(0,1fr)_220px] gap-3 max-[700px]:grid-cols-1">
                {accent}
                {pageUrl ? <BlockButton tooltip={t('tips.mods.modPage')} title={t('mods.details.openNexus')} subtitle={t('mods.details.openNexusSub')} onClick={() => void openExternal(pageUrl)} /> : null}
            </div>
        </div>
    );
}
