/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/ui/ProgressBar.tsx
* 
* Accessible progress bar with tones and sizes that also supports an indeterminate state.
* 
*/
import { cn } from '@/lib/cn';
import type { Tone } from './Badge';

export interface ProgressBarProps {
    /** 0..1, or null for indeterminate. */
    value: number | null;
    tone?: Exclude<Tone, 'neutral' | 'secondary'> | 'accent';
    /** xs: the footer meter · sm: rows · md: dialogs · lg: big downloads. */
    size?: 'xs' | 'sm' | 'md' | 'lg';
    /** Accessible name. */
    label: string;
    className?: string;
}

const FILL = {
    primary: 'bg-pri-hi',
    accent: 'bg-acc-hi',
    info: 'bg-info-ink',
    success: 'bg-success-ink',
    warning: 'bg-warning-ink',
    danger: 'bg-danger-ink',
} as const;

const SIZES = { xs: 'h-2 border', sm: 'h-2.5 border-2', md: 'h-3.5 border-3', lg: 'h-5 border-3' } as const;

/** A meter in an inset track (edge rim). Indeterminate when value is null. */
export function ProgressBar({ value, tone = 'primary', size = 'sm', label, className }: ProgressBarProps) {
    const clamped = value === null ? null : Math.min(1, Math.max(0, value));
    return (
        <div
            role="progressbar"
            aria-label={label}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={clamped === null ? undefined : Math.round(clamped * 100)}
            className={cn('relative w-full overflow-hidden rounded-[4px] border-edge bg-edge2', SIZES[size], className)}
        >
            {clamped === null ? (
                <div className={cn('absolute inset-y-0 w-2/5 animate-indeterminate', FILL[tone])} />
            ) : (
                <div className={cn('h-full transition-[width] duration-300 ease-out', FILL[tone])} style={{ width: `${clamped * 100}%` }} />
            )}
        </div>
    );
}
