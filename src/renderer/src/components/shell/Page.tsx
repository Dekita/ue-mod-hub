import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface PageProps {
    children: ReactNode;
    className?: string;
    /** Content width. 'full' for screens that manage their own layout (logs, lists). */
    width?: 'narrow' | 'default' | 'wide' | 'full';
}

const WIDTHS = { narrow: 'max-w-[760px]', default: 'max-w-[1040px]', wide: 'max-w-[1400px]', full: 'max-w-none' } as const;

/** Standard page container inside the main scroll area. */
export function Page({ children, className, width = 'default' }: PageProps) {
    return <div className={cn('mx-auto w-full px-6 pt-5 pb-10', WIDTHS[width], className)}>{children}</div>;
}

export interface PageHeaderProps {
    title: ReactNode;
    description?: ReactNode;
    /** Right-aligned buttons. */
    actions?: ReactNode;
    /** Small icon/art before the title. */
    icon?: ReactNode;
    /** Row under the title (tabs, filters). */
    children?: ReactNode;
    className?: string;
}

/** Page title block: h1 + description + actions. One per screen. */
export function PageHeader({ title, description, actions, icon, children, className }: PageHeaderProps) {
    return (
        <header className={cn('mb-5', className)}>
            <div className="flex items-start gap-4">
                {icon ? <div className="shrink-0">{icon}</div> : null}
                <div className="min-w-0 flex-1">
                    <h1 className="text-2xl font-semibold tracking-tight text-fg">{title}</h1>
                    {description ? <p className="mt-1 text-sm text-fg-muted">{description}</p> : null}
                </div>
                {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
            </div>
            {children ? <div className="mt-4">{children}</div> : null}
        </header>
    );
}
