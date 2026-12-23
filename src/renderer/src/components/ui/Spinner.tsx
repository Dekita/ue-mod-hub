/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/ui/Spinner.tsx
* 
* Small spinning loading indicator with sizes and an optional accessible label.
* 
*/
import { cn } from '@/lib/cn';

export interface SpinnerProps {
    size?: 'xs' | 'sm' | 'md' | 'lg';
    className?: string;
    /** Accessible label; omit when the surrounding element already announces the busy state. */
    label?: string;
}

const SIZES = { xs: 'size-3', sm: 'size-4', md: 'size-5', lg: 'size-9' } as const;

export function Spinner({ size = 'sm', className, label }: SpinnerProps) {
    return (
        <svg
            viewBox="0 0 24 24"
            fill="none"
            className={cn('shrink-0 animate-spin motion-reduce:animate-[spin_1.5s_linear_infinite]', SIZES[size], className)}
            role={label ? 'status' : undefined}
            aria-label={label}
            aria-hidden={label ? undefined : true}
        >
            <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="4" />
            <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
        </svg>
    );
}
