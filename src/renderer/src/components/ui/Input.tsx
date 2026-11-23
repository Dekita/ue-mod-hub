import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/lib/cn';
import type { IconComponent } from './Button';

/** The dark inset well every text control shares. */
export const fieldClasses =
    'w-full min-w-0 rounded-lg border-3 border-edge bg-inset text-text placeholder:text-muted transition-colors duration-150 ' +
    'hover:border-[color-mix(in_oklab,var(--c-edge),var(--c-muted)_22%)] focus-visible:border-acc-text focus-visible:outline-none ' +
    'disabled:cursor-not-allowed disabled:opacity-55 aria-invalid:border-danger-ink';

export interface InputProps extends Omit<ComponentProps<'input'>, 'size'> {
    size?: 'sm' | 'md' | 'lg';
    /** Icon inside the field on the left (search fields only). */
    icon?: IconComponent;
    /** Element inside the field on the right (e.g. a clear button). */
    trailing?: ReactNode;
    invalid?: boolean;
    containerClassName?: string;
}

const SIZES = { sm: 'h-9 text-sm px-3', md: 'h-11 text-base px-3.5', lg: 'h-12 text-lg px-4' } as const;

export function Input({ size = 'md', icon: Icon, trailing, invalid, className, containerClassName, ...rest }: InputProps) {
    return (
        <div className={cn('relative flex min-w-0 items-center', containerClassName)}>
            {Icon ? <Icon className="pointer-events-none absolute left-3.5 size-4 text-muted" aria-hidden /> : null}
            <input aria-invalid={invalid || undefined} className={cn(fieldClasses, SIZES[size], Icon && 'pl-10', trailing ? 'pr-11' : null, className)} {...rest} />
            {trailing ? <div className="absolute right-1.5 flex items-center">{trailing}</div> : null}
        </div>
    );
}

export interface TextareaProps extends ComponentProps<'textarea'> {
    invalid?: boolean;
}

export function Textarea({ invalid, className, rows = 4, ...rest }: TextareaProps) {
    return <textarea rows={rows} aria-invalid={invalid || undefined} className={cn(fieldClasses, 'resize-y px-3.5 py-2.5 text-base leading-relaxed', className)} {...rest} />;
}
