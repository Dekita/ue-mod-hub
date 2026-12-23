/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/ui/Input.tsx
* 
* Text input and search input components sharing the dark inset field styling.
* 
*/
import { Search } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/lib/cn';
import type { IconComponent } from './Button';
import { IconButton } from './IconButton';
import { CrossIcon } from './Icons';

/** The dark inset well every text control shares. */
export const fieldClasses =
    'w-full min-w-0 rounded-lg border-3 border-edge bg-[color-mix(in_oklab,var(--c-inset)_var(--well-alpha),transparent)] text-text placeholder:text-muted transition-colors duration-150 ' +
    'hover:border-[color-mix(in_oklab,var(--c-edge),var(--c-muted)_22%)] focus-visible:border-acc-text focus-visible:outline-none ' +
    'disabled:cursor-not-allowed disabled:opacity-55 aria-invalid:border-danger-ink';

export interface InputProps extends Omit<ComponentProps<'input'>, 'size'> {
    /** md 46px (matches sm blocks and segmented strips) · sm 34px (compact toolbars, matches xs blocks). */
    size?: 'sm' | 'md';
    /** Icon inside the field on the left (search fields only). */
    icon?: IconComponent;
    /** Element inside the field on the right (e.g. a clear button). */
    trailing?: ReactNode;
    invalid?: boolean;
    containerClassName?: string;
}

export const FIELD_SIZES = { sm: 'h-[34px] text-sm px-3', md: 'h-[46px] text-base px-3.5' } as const;

export function Input({ size = 'md', icon: Icon, trailing, invalid, className, containerClassName, ...rest }: InputProps) {
    return (
        <div className={cn('relative flex min-w-0 items-center', containerClassName)}>
            {Icon ? <Icon className="pointer-events-none absolute left-3.5 size-4 text-muted" aria-hidden /> : null}
            <input aria-invalid={invalid || undefined} className={cn(fieldClasses, FIELD_SIZES[size], Icon && 'pl-10', trailing ? 'pr-11' : null, className)} {...rest} />
            {trailing ? <div className="absolute right-1.5 flex items-center">{trailing}</div> : null}
        </div>
    );
}

export interface TextareaProps extends ComponentProps<'textarea'> {
    invalid?: boolean;
}

export interface SearchInputProps extends Omit<InputProps, 'icon' | 'trailing' | 'value' | 'onChange'> {
    value: string;
    onValueChange: (value: string) => void;
    /** Accessible name of the clear button. */
    clearLabel: string;
}

/**
 * The one search field: magnifier on the left, ✕ on the right while there is text, Esc clears.
 *
 *   <SearchInput value={q} onValueChange={setQ} placeholder={t('common.search')} aria-label={t('common.search')} clearLabel={t('common.clear')} />
 */
export function SearchInput({ value, onValueChange, clearLabel, onKeyDown, ...rest }: SearchInputProps) {
    return (
        <Input
            {...rest}
            icon={Search}
            value={value}
            onChange={(e) => onValueChange(e.target.value)}
            onKeyDown={(e) => {
                if (e.key === 'Escape' && value) {
                    e.stopPropagation();
                    onValueChange('');
                }
                onKeyDown?.(e);
            }}
            trailing={value ? <IconButton icon={CrossIcon} size="xs" label={clearLabel} tooltip={false} onClick={() => onValueChange('')} /> : null}
        />
    );
}

export function Textarea({ invalid, className, rows = 4, ...rest }: TextareaProps) {
    return <textarea rows={rows} aria-invalid={invalid || undefined} className={cn(fieldClasses, 'resize-y px-3.5 py-2.5 text-base leading-relaxed', className)} {...rest} />;
}
