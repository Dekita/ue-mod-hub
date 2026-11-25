import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { LinkProps } from 'react-router-dom';
import { blockClasses } from './Button';
import type { BlockSizing, BlockVariant } from './Button';

export type BlockLinkProps = Omit<LinkProps, 'title'> &
    BlockSizing & {
        /** Bold first line. */
        title: ReactNode;
        variant?: BlockVariant;
    };

/**
 * A BlockButton that navigates: a router Link with the same block look and sizes. Use it for
 * every block that goes to another screen ("Connect Nexus Mods" → Settings).
 *
 *   <BlockLink to="/mods/lists" title="Load New Modlist" subtitle="Change your active mods!" />
 */
export function BlockLink({ title, subtitle, variant = 'default', size = 'md', className, children, ...rest }: BlockLinkProps) {
    return (
        <Link className={blockClasses(variant, size, className)} {...rest}>
            <span className="umh-blk-title">{title}</span>
            {subtitle ? <span className="umh-blk-sub">{subtitle}</span> : null}
            {children}
        </Link>
    );
}
