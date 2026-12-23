/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/mods/ModDetails.tsx
*
* A Nexus mod's details: title and facts, the picture gallery (with lightbox and a soft backdrop of
* the picked picture), Details / Files / Changelog (+ Manage when installed) and the main-file
* install block, in the details dialog. Opened from a list, ‹ › and ← / → step through that list.
*
* Data: the v3 gallery (`nexus.media`, key optional) always; the v1 mod (`nexus.mod`) and files with
* a key. Without a key the v3 details stand in, so a mod can be looked at before connecting Nexus;
* where Nexus withholds a mod (adult, without a key) an installed mod falls back to its own record.
*
*/
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type { NexusMod } from '@shared/types';
import { Dialog, ErrorState, Facts, Skeleton, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui';
import { PlainText } from '@/components/safe';
import { cn } from '@/lib/cn';
import { formatCompact, formatRelative } from '@/lib/format';
import { useI18n } from '@/i18n';
import { Lightbox } from './gallery/Lightbox';
import { ModBackdrop } from './gallery/ModBackdrop';
import type { InstallContext } from './install-context';
import { ManageInstalled } from './ManageInstalled';
import { DetailsFooter } from './ModDetailsFooter';
import { useDetailsStepping } from './ModDetailsNav';
import type { ModDetailsNav } from './ModDetailsNav';
import { ChangelogPanel, DescriptionPanel, FilesPanel } from './ModDetailsPanels';
import { useModDetails } from './useModDetails';

export type { ModDetailsNav } from './ModDetailsNav';

type DetailsTab = 'description' | 'files' | 'changelog' | 'manage';

export interface ModDetailsProps {
    ctx: InstallContext;
    modId: number;
    /** The list entry the mod was opened from: shown at once while its details load. */
    summary?: NexusMod | null;
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
    /** The list it was opened from: steps to the mod before / after (null at either end). */
    nav?: ModDetailsNav | null;
    className?: string;
}

export function ModDetails({ ctx, modId, summary, open = true, onOpenChange, nav, className }: ModDetailsProps) {
    const { t, locale } = useI18n();
    const { game } = ctx;
    const navigate = useNavigate();
    const [, setParams] = useSearchParams();
    /** Shows another mod (a requirement) in this window; Back returns here. */
    const openMod = (id: number) =>
        setParams((prev) => {
            const next = new URLSearchParams(prev);
            next.set('mod', String(id));
            return next;
        });
    const [tab, setTab] = useState<DetailsTab>('description');
    const [picked, setPicked] = useState(0);
    const [lightbox, setLightbox] = useState<number | null>(null);
    // Stepping to another mod keeps the tab but starts its gallery from the first picture.
    const [shownId, setShownId] = useState(modId);
    if (shownId !== modId) {
        setShownId(modId);
        setPicked(0);
        setLightbox(null);
    }
    const details = useModDetails(ctx, modId, summary, picked);
    const { mod, media, files, installed, data, loading, failed, hidden, pageUrl, ordered, main, gallery, backdrop, category, name } = details;
    const activeTab: DetailsTab = tab === 'manage' && !installed ? 'description' : tab;

    const title = loading ? <Skeleton className="h-7 w-72" /> : <PlainText text={name} lines={2} />;
    // The installed record has no author or counts: those facts are left out rather than shown as 0.
    const fromRecord = !details.fromNexus;
    const facts = data ? (
        <Facts
            parts={[
                data.author || data.uploaderName ? <PlainText key="by" text={t('mods.details.by', { author: data.author || data.uploaderName })} /> : null,
                data.version ? t('mods.details.version', { version: data.version }) : null,
                category ? <PlainText key="cat" text={category} /> : null,
                fromRecord ? null : (
                    <>
                        <em>{formatCompact(data.downloads, locale)}</em> {t('mods.details.downloadsWord')}
                    </>
                ),
                fromRecord ? null : (
                    <>
                        <em>{formatCompact(data.endorsements, locale)}</em> {t('mods.details.endorsementsWord')}
                    </>
                ),
                data.updatedAt ? t('mods.details.updatedAgo', { time: formatRelative(data.updatedAt, locale) }) : null,
                data.adult ? t('mods.browse.adult') : null,
            ]}
        />
    ) : undefined;

    const tabs = (
        <TabsList aria-label={t('mods.details.tabsLabel')}>
            <TabsTrigger value="description">{t('mods.details.tabs.description')}</TabsTrigger>
            <TabsTrigger value="files" adornment={ctx.hasKey && files.data ? ordered.length : null}>
                {t('mods.details.tabs.files')}
            </TabsTrigger>
            <TabsTrigger value="changelog">{t('mods.details.tabs.changelog')}</TabsTrigger>
            {installed ? <TabsTrigger value="manage">{t('mods.details.tabs.manage')}</TabsTrigger> : null}
        </TabsList>
    );

    const body = failed ? (
        <ErrorState
            title={t('mods.details.notFound')}
            error={ctx.hasKey ? mod.error : media.error}
            onRetry={() => void (ctx.hasKey ? mod.refetch() : media.refetch())}
            retrying={mod.isFetching || media.isFetching}
        />
    ) : (
        <>
            <DescriptionPanel details={details} gameId={game.id} modId={modId} summary={summary} picked={picked} onPick={setPicked} onExpand={setLightbox} onOpenMod={openMod} onOpenLoaders={() => void navigate('/play')} />

            <FilesPanel details={details} ctx={ctx} modId={modId} />

            <ChangelogPanel details={details} />

            {installed ? (
                <TabsContent value="manage">
                    <ManageInstalled gameId={game.id} mod={installed} onReinstall={() => setTab('files')} />
                </TabsContent>
            ) : null}
        </>
    );

    const footer = <DetailsFooter ctx={ctx} modId={modId} main={main} filesLoading={files.isLoading} pageUrl={pageUrl} />;
    const viewer = (
        <Lightbox
            images={gallery}
            index={lightbox}
            onIndexChange={(index) => {
                setLightbox(index);
                // The gallery (and backdrop) follow the viewer, so closing it lands on the same picture.
                if (index !== null) setPicked(index);
            }}
            modName={name}
            hidden={hidden}
        />
    );

    const { onKeyDown, navButtons, onOpenAutoFocus, onCloseAutoFocus } = useDetailsStepping(nav, modId);

    const content = (
        <Dialog
            open={open}
            onOpenChange={onOpenChange ?? (() => undefined)}
            size="lg"
            className={cn('isolate h-[min(880px,100%)]', className)}
            title={title}
            description={facts}
            headerActions={navButtons}
            onKeyDown={onKeyDown}
            bodyKey={modId}
            onOpenAutoFocus={onOpenAutoFocus}
            onCloseAutoFocus={onCloseAutoFocus}
            media={
                <>
                    <ModBackdrop src={hidden ? null : backdrop} />
                    {tabs}
                </>
            }
            footerClassName="block"
            footer={footer}
        >
            {body}
        </Dialog>
    );

    return (
        <Tabs value={activeTab} onValueChange={(v) => setTab(v as DetailsTab)}>
            {content}
            {viewer}
        </Tabs>
    );
}
