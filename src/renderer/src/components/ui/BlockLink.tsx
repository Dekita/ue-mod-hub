/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/ui/BlockLink.tsx
* 
* Router link styled as a chunky block button with a bold title line.
* 
*/
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { LinkProps } from 'react-router-dom';
import { blockClasses } from './Button';
import type { BlockSizing, BlockVariant } from './Button';
import { Tooltip } from './Tooltip';
import type { TooltipSide } from './Tooltip';

export type BlockLinkProps = Omit<LinkProps, 'title'> &
    BlockSizing & {
        /** Bold first line. */
        title: ReactNode;
        variant?: BlockVariant;
        /** Hover/focus hint: where it leads, beyond its label. */
        tooltip?: ReactNode;
        tooltipSide?: TooltipSide;
    };

/**
 * A BlockButton that navigates: a router Link with the same block look and sizes. Use it for
 * every block that goes to another screen ("Connect Nexus Mods" → Settings).
 *
 *   <BlockLink to="/collections" title="Load A Collection" subtitle="Changes your installed mods" />
 */
export function BlockLink({ title, subtitle, variant = 'default', size = 'md', className, children, tooltip, tooltipSide, ...rest }: BlockLinkProps) {
    return (
        <Tooltip content={tooltip} side={tooltipSide}>
            <Link className={blockClasses(variant, size, className)} {...rest}>
                <span className="umh-blk-title">{title}</span>
                {subtitle ? <span className="umh-blk-sub">{subtitle}</span> : null}
                {children}
            </Link>
        </Tooltip>
    );
}
