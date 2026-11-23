import type { ReactNode } from 'react';
import { Facts } from '@/components/ui';
import type { FactPart } from '@/components/ui';
import { cn } from '@/lib/cn';

export interface PageProps {
    children: ReactNode;
    className?: string;
    /** Content width. 'full' for screens that manage their own layout (logs, lists). */
    width?: 'narrow' | 'default' | 'wide' | 'full';
}

const WIDTHS = { narrow: 'max-w-[960px]', default: 'max-w-[1280px]', wide: 'max-w-[1600px]', full: 'max-w-none' } as const;

/**
 * Standard page container inside the main scroll area: the mockup's 34px top / 80px side padding
 * (32px on narrow windows), children stacked with a 20px gap.
 */
export function Page({ children, className, width = 'default' }: PageProps) {
    return <div className={cn('mx-auto flex w-full flex-col gap-5 px-8 pt-[34px] pb-10 min-[1200px]:px-20', WIDTHS[width], className)}>{children}</div>;
}

export interface PageHeaderProps {
    title: ReactNode;
    /** Muted line under the title. Pass `facts` instead for the "**5 servers** listed · …" line. */
    description?: ReactNode;
    /** Facts line parts (see Facts); shown instead of description. */
    facts?: readonly (FactPart | null | false | undefined)[];
    /** Right-aligned controls (search field, block buttons). */
    actions?: ReactNode;
    /** @deprecated Ignored: page titles carry no icon. */
    icon?: ReactNode;
    /** Row under the title (a segmented strip, filters). */
    children?: ReactNode;
    /** lg: the 40px display title (Play); md: 32px (most pages). */
    size?: 'md' | 'lg';
    className?: string;
}

/** Page title block: heavy h1 + facts/description + actions. One per screen. */
export function PageHeader({ title, description, facts, actions, icon: _icon, children, size = 'md', className }: PageHeaderProps) {
    return (
        <header className={cn('flex flex-col gap-4', className)}>
            <div className="flex items-center gap-3.5">
                <div className="min-w-0 flex-1">
                    <h1 className={cn('umh-h1', size === 'md' && 'text-[1.75rem]')}>{title}</h1>
                    {facts ? <Facts parts={facts} className="mt-1" /> : description ? <p className="mt-1 text-[0.875rem] text-muted">{description}</p> : null}
                </div>
                {actions ? <div className="flex shrink-0 flex-wrap items-center gap-3.5">{actions}</div> : null}
            </div>
            {children}
        </header>
    );
}
