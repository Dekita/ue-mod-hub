import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { LinkProps } from 'react-router-dom';
import { blockClasses } from './Button';
import type { BlockSize, BlockVariant } from './Button';

export interface BlockLinkProps extends Omit<LinkProps, 'title'> {
    /** Bold first line. */
    title: ReactNode;
    /** Short, playful second line ("Change your active mods!"). */
    subtitle?: ReactNode;
    variant?: BlockVariant;
    size?: BlockSize;
}

/**
 * A BlockButton that navigates: a router Link with the same two-line block look.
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
