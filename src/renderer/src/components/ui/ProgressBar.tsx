import { cn } from '@/lib/cn';
import type { Tone } from './Badge';

export interface ProgressBarProps {
    /** 0..1, or null for indeterminate. */
    value: number | null;
    tone?: Exclude<Tone, 'neutral' | 'secondary'>;
    size?: 'xs' | 'sm' | 'md';
    /** Accessible name. */
    label: string;
    className?: string;
}

const FILL = {
    primary: 'bg-primary-ink',
    info: 'bg-info-ink',
    success: 'bg-success-ink',
    warning: 'bg-warning-ink',
    danger: 'bg-danger-ink',
} as const;

const SIZES = { xs: 'h-1', sm: 'h-1.5', md: 'h-2' } as const;

export function ProgressBar({ value, tone = 'primary', size = 'sm', label, className }: ProgressBarProps) {
    const clamped = value === null ? null : Math.min(1, Math.max(0, value));
    return (
        <div
            role="progressbar"
            aria-label={label}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={clamped === null ? undefined : Math.round(clamped * 100)}
            className={cn('relative w-full overflow-hidden rounded-full bg-surface-3', SIZES[size], className)}
        >
            {clamped === null ? (
                <div className={cn('absolute inset-y-0 w-2/5 animate-indeterminate rounded-full', FILL[tone])} />
            ) : (
                <div className={cn('h-full rounded-full transition-[width] duration-300 ease-out', FILL[tone])} style={{ width: `${clamped * 100}%` }} />
            )}
        </div>
    );
}
