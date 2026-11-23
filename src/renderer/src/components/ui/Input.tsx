import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/lib/cn';
import type { IconComponent } from './Button';

const fieldBase =
    'w-full min-w-0 rounded-md border bg-surface-0/60 text-fg placeholder:text-fg-subtle transition-colors ' +
    'border-line hover:border-line-strong focus-visible:border-focus focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-focus/40 ' +
    'disabled:cursor-not-allowed disabled:opacity-55 aria-invalid:border-danger-ink';

export interface InputProps extends Omit<ComponentProps<'input'>, 'size'> {
    size?: 'sm' | 'md' | 'lg';
    /** Icon inside the field on the left. */
    icon?: IconComponent;
    /** Element inside the field on the right (e.g. a clear button). */
    trailing?: ReactNode;
    invalid?: boolean;
    containerClassName?: string;
}

const SIZES = { sm: 'h-7 text-xs px-2', md: 'h-8 text-sm px-2.5', lg: 'h-10 text-base px-3' } as const;

export function Input({ size = 'md', icon: Icon, trailing, invalid, className, containerClassName, ...rest }: InputProps) {
    return (
        <div className={cn('relative flex items-center', containerClassName)}>
            {Icon ? <Icon className="pointer-events-none absolute left-2.5 size-4 text-fg-subtle" aria-hidden /> : null}
            <input
                aria-invalid={invalid || undefined}
                className={cn(fieldBase, SIZES[size], Icon && 'pl-8', trailing ? 'pr-9' : null, className)}
                {...rest}
            />
            {trailing ? <div className="absolute right-1 flex items-center">{trailing}</div> : null}
        </div>
    );
}

export interface TextareaProps extends ComponentProps<'textarea'> {
    invalid?: boolean;
}

export function Textarea({ invalid, className, rows = 4, ...rest }: TextareaProps) {
    return (
        <textarea
            rows={rows}
            aria-invalid={invalid || undefined}
            className={cn(fieldBase, 'resize-y px-2.5 py-2 text-sm leading-relaxed', className)}
            {...rest}
        />
    );
}
