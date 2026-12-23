/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/ui/Caret.tsx
* 
* Thick dropdown caret icon that flips when its menu is open.
* 
*/
import { cn } from '@/lib/cn';

/** The mockup's thick dropdown caret. */
export function Caret({ className, open }: { className?: string; open?: boolean }) {
    return (
        <svg
            viewBox="0 0 18 18"
            fill="none"
            stroke="currentColor"
            strokeWidth={2.4}
            strokeLinecap="round"
            strokeLinejoin="round"
            className={cn('size-[18px] shrink-0 transition-transform duration-150', open && 'rotate-180', className)}
            aria-hidden
        >
            <path d="M4 7l5 5 5-5" />
        </svg>
    );
}
