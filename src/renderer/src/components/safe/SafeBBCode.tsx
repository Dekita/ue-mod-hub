/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/safe/SafeBBCode.tsx
* 
* Renders untrusted BBCode as safe React elements with sanitized links, images and colors.
* 
*/
import { memo, useMemo } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { nexusImageUrl, safeImageUrl, safeLinkUrl, youtubeId } from '@/lib/safe-url';
import { useI18n } from '@/i18n';
import { parseBBCode, safeColor, sizeStep } from './bbcode';
import { stripUnsafeChars } from './entities';
import type { BBNode } from './bbcode';
import { ExternalImagePlaceholder } from './ExternalImagePlaceholder';
import type { ExternalImage } from './ExternalImagePlaceholder';
import { ExternalLink } from './ExternalLink';

export interface SafeBBCodeProps {
    /** UNTRUSTED BBCode/HTML-ish text (e.g. a Nexus mod description). */
    source: string | null | undefined;
    className?: string;
    /** The mod's page on nexusmods.com: placeholders for images hosted elsewhere link to it. */
    pageUrl?: string | null;
}

interface Labels {
    spoiler: string;
    quoteBy: (name: string) => string;
    youtube: string;
    /** The mod's page, offered by placeholders for images hosted elsewhere. */
    pageUrl: string | null;
}

const SIZE_CLASSES = ['', 'text-xs', 'text-sm', 'text-base', 'text-lg', 'text-xl', 'text-2xl', 'text-3xl'] as const;
const ALIGN: Record<string, CSSProperties['textAlign']> = { center: 'center', left: 'left', right: 'right' };

/** An https image off Nexus Mods (shown as a placeholder), or null for a Nexus or unusable one. */
function externalOf(raw: string, href: string | null): ExternalImage | null {
    const safe = safeImageUrl(raw);
    if (!safe || nexusImageUrl(raw)) return null;
    return { host: new URL(safe).hostname, href };
}

/** A node that is only an image from outside Nexus: a bare `[img]`, or a `[url=…]` around one. */
function externalImage(node: BBNode): ExternalImage | null {
    if (node.type === 'raw' && node.name === 'img') return externalOf(node.content, null);
    if (node.type === 'tag' && node.name === 'url') {
        const inner = node.children.filter((child) => child.type !== 'br' && !(child.type === 'text' && !child.text.trim()));
        const only = inner.length === 1 ? inner[0] : undefined;
        if (only?.type === 'raw' && only.name === 'img') return externalOf(only.content, node.param ? safeLinkUrl(node.param) : null);
    }
    return null;
}

const isBlank = (node: BBNode) => node.type === 'br' || (node.type === 'text' && !node.text.trim());

/** Renders nodes in order; a run of external images (blank lines between allowed) becomes one placeholder. */
function renderNodes(nodes: BBNode[], labels: Labels, keyPrefix: string): ReactNode[] {
    const out: ReactNode[] = [];
    for (let index = 0; index < nodes.length; index++) {
        const node = nodes[index] as BBNode;
        const first = externalImage(node);
        if (!first) {
            out.push(renderNode(node, labels, `${keyPrefix}.${index}`));
            continue;
        }
        const run = [first];
        let last = index;
        for (let next = index + 1; next < nodes.length; next++) {
            const candidate = nodes[next] as BBNode;
            if (isBlank(candidate)) continue;
            const image = externalImage(candidate);
            if (!image) break;
            run.push(image);
            last = next;
        }
        out.push(<ExternalImagePlaceholder key={`${keyPrefix}.${index}`} images={run} pageUrl={labels.pageUrl} />);
        index = last;
    }
    return out;
}

function renderNode(node: BBNode, labels: Labels, key: string): ReactNode {
    switch (node.type) {
        case 'text':
            return node.text;
        case 'br':
            return <br key={key} />;
        case 'hr':
            return <hr key={key} />;
        case 'raw':
            return renderRaw(node, labels, key);
        case 'tag': {
            const children = renderNodes(node.children, labels, key);
            switch (node.name) {
                case 'b':
                    return <strong key={key}>{children}</strong>;
                case 'i':
                    return <em key={key}>{children}</em>;
                case 'u':
                    return (
                        <span key={key} className="underline">
                            {children}
                        </span>
                    );
                case 's':
                    return <s key={key}>{children}</s>;
                case 'size': {
                    const step = sizeStep(node.param);
                    return (
                        <span key={key} className={step ? SIZE_CLASSES[step] : undefined}>
                            {children}
                        </span>
                    );
                }
                case 'color': {
                    const color = safeColor(node.param);
                    return (
                        <span key={key} style={color ? { color } : undefined}>
                            {children}
                        </span>
                    );
                }
                case 'font':
                    return <span key={key}>{children}</span>;
                case 'center':
                case 'left':
                case 'right':
                    return (
                        <div key={key} style={{ textAlign: ALIGN[node.name] }}>
                            {children}
                        </div>
                    );
                case 'url': {
                    const href = node.param ? safeLinkUrl(node.param) : null;
                    return href ? (
                        <ExternalLink key={key} href={href}>
                            {children}
                        </ExternalLink>
                    ) : (
                        <span key={key}>{children}</span>
                    );
                }
                case 'list': {
                    const ordered = node.param !== null && /^[1aAiI]$/.test(node.param);
                    const items = node.children.map((child, i) =>
                        child.type === 'tag' && child.name === '*' ? (
                            <li key={`${key}.${i}`}>{renderNodes(child.children, labels, `${key}.${i}`)}</li>
                        ) : child.type === 'br' || (child.type === 'text' && !child.text.trim()) ? null : (
                            <li key={`${key}.${i}`} className="list-none">
                                {renderNode(child, labels, `${key}.${i}`)}
                            </li>
                        ),
                    );
                    return ordered ? <ol key={key}>{items}</ol> : <ul key={key}>{items}</ul>;
                }
                case '*':
                    return <span key={key}>{children}</span>;
                case 'quote':
                    return (
                        <blockquote key={key}>
                            {node.param ? <div className="mb-1 text-xs font-semibold text-muted">{labels.quoteBy(node.param)}</div> : null}
                            {children}
                        </blockquote>
                    );
                case 'heading':
                    return <h3 key={key}>{children}</h3>;
                case 'spoiler':
                    return (
                        <details key={key} className="my-2 rounded-md border border-edge bg-card/60 px-3 py-1.5">
                            <summary className="cursor-pointer text-sm font-medium text-muted select-none">{node.param ?? labels.spoiler}</summary>
                            <div className="pt-1.5">{children}</div>
                        </details>
                    );
                default:
                    return <span key={key}>{children}</span>;
            }
        }
    }
}

function renderRaw(node: Extract<BBNode, { type: 'raw' }>, labels: Labels, key: string): ReactNode {
    switch (node.name) {
        case 'code':
            return (
                <pre key={key}>
                    <code>{node.content}</code>
                </pre>
            );
        case 'img': {
            const src = nexusImageUrl(node.content);
            if (!src) {
                const external = externalOf(node.content, null);
                return external ? <ExternalImagePlaceholder key={key} images={[external]} pageUrl={labels.pageUrl} /> : null;
            }
            return (
                <img
                    key={key}
                    src={src}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    referrerPolicy="no-referrer"
                    draggable={false}
                    className="my-1 inline-block max-h-[640px] max-w-full rounded-md align-middle"
                />
            );
        }
        case 'youtube': {
            const id = youtubeId(node.content);
            if (!id) return <span key={key}>{node.content}</span>;
            return (
                <ExternalLink key={key} href={`https://www.youtube.com/watch?v=${id}`}>
                    {labels.youtube}
                </ExternalLink>
            );
        }
        case 'url': {
            const href = safeLinkUrl(node.content);
            return href ? (
                <ExternalLink key={key} href={href}>
                    {node.content.trim()}
                </ExternalLink>
            ) : (
                <span key={key}>{node.content}</span>
            );
        }
    }
}

/**
 * Renders untrusted BBCode as React elements: no dangerouslySetInnerHTML, no HTML strings.
 * Links open in the system browser (http/https only); images load only from Nexus Mods over
 * https, lazily and without a referrer. Images from other sites become a placeholder that names
 * the site and offers the mod's page (see `nexusImageUrl`). Bidi overrides and control characters
 * are taken out of the text, written out or as entities.
 */
export const SafeBBCode = memo(function SafeBBCode({ source, className, pageUrl = null }: SafeBBCodeProps) {
    const { t } = useI18n();
    // Before parsing, so no text, tag parameter (a quote's name, a spoiler's title) or code block keeps one.
    const tree = useMemo(() => parseBBCode(stripUnsafeChars(source ?? '')), [source]);
    const labels = useMemo<Labels>(
        () => ({
            spoiler: t('content.spoiler'),
            quoteBy: (name) => t('content.quoteBy', { name }),
            youtube: t('content.youtube'),
            pageUrl,
        }),
        [t, pageUrl],
    );
    const content = useMemo(() => renderNodes(tree, labels, 'n'), [tree, labels]);
    return <div className={cn('prose-umh', className)}>{content}</div>;
});
