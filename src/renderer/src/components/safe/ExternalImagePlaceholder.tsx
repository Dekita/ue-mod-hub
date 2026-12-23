/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/safe/ExternalImagePlaceholder.tsx
*
* Stands in for description images hosted outside Nexus Mods, which the app does not load: what
* they were (alt text or a count), where they are from, their links, a way to see them on the mod's
* page, and a "Why?" that explains. A run of them is one placeholder. Only the image addresses are
* read; nothing is ever fetched from those hosts.
*
*/
import { useState } from 'react';
import { BlockButton, Button, Dialog, Inset } from '@/components/ui';
import { useI18n } from '@/i18n';
import { ExternalLink, openExternal } from './ExternalLink';
import { PlainText } from './PlainText';

/** How many hosts are named before the rest are counted. */
const NAMED_HOSTS = 3;

export interface ExternalImage {
    /** Host it would have loaded from, e.g. `i.imgur.com`. */
    host: string;
    /** Where the image links to, when it is wrapped in a link (already checked http/https). */
    href: string | null;
}

export interface ExternalImagePlaceholderProps {
    images: readonly ExternalImage[];
    /** The mod's page on nexusmods.com, which shows the images; no button without one. */
    pageUrl?: string | null;
}

export function ExternalImagePlaceholder({ images, pageUrl }: ExternalImagePlaceholderProps) {
    const { t } = useI18n();
    const [why, setWhy] = useState(false);
    const hosts = [...new Set(images.map((image) => image.host))];
    const named = hosts.slice(0, NAMED_HOSTS).join(', ');
    const from = hosts.length > NAMED_HOSTS ? t('content.externalImages.more', { hosts: named, count: hosts.length - NAMED_HOSTS }) : named;
    const links = [...new Set(images.flatMap((image) => (image.href ? [image.href] : [])))];
    const linkLabel = (href: string) => new URL(href).hostname.replace(/^www\./, '');
    return (
        <Inset data-external-images className="my-3 flex flex-col gap-2.5 px-4 py-3 text-left not-italic">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <p className="min-w-0 flex-1 text-sm">
                    <span className="font-bold text-heading">{t('content.externalImages.title', { count: images.length })}</span>
                    <span className="text-muted">
                        {' · '}
                        <PlainText text={t('content.externalImages.from', { from })} />
                    </span>
                </p>
                <div className="flex shrink-0 items-center gap-3">
                    {pageUrl ? <BlockButton size="xs" tooltip={t('tips.content.viewImages')} title={t('content.externalImages.view')} onClick={() => void openExternal(pageUrl)} /> : null}
                    <Button variant="link" onClick={() => setWhy(true)}>
                        {t('content.externalImages.why')}
                    </Button>
                </div>
            </div>
            {links.length > 0 ? (
                <p className="flex flex-wrap gap-x-3 gap-y-1 text-sm text-muted">
                    <span>{t('content.externalImages.linksTo')}</span>
                    {links.slice(0, 8).map((href) => (
                        <ExternalLink key={href} href={href}>
                            {linkLabel(href)}
                        </ExternalLink>
                    ))}
                </p>
            ) : null}
            <Dialog
                open={why}
                onOpenChange={setWhy}
                size="sm"
                title={t('content.externalImages.whyTitle')}
                footer={
                    <>
                        {pageUrl ? (
                            <BlockButton
                                size="sm"
                                variant="primary"
                                title={t('content.externalImages.view')}
                                onClick={() => {
                                    setWhy(false);
                                    void openExternal(pageUrl);
                                }}
                            />
                        ) : null}
                        <BlockButton size="sm" title={t('common.close')} onClick={() => setWhy(false)} />
                    </>
                }
            >
                <p className="text-text">{t('content.externalImages.whyBody')}</p>
            </Dialog>
        </Inset>
    );
}
