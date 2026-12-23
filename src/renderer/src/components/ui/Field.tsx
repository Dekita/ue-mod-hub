/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/ui/Field.tsx
* 
* Form field wrapper that gives a control a label, description, error and linked ids.
* 
*/
import { useId } from 'react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface FieldProps {
    label: ReactNode;
    description?: ReactNode;
    error?: ReactNode;
    /** Receives the generated id to put on the control. */
    children: (props: { id: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean }) => ReactNode;
    className?: string;
}

/** Stacked label + control + help/error text, wired for accessibility. */
export function Field({ label, description, error, children, className }: FieldProps) {
    const id = useId();
    const descId = description ? `${id}-desc` : undefined;
    const errId = error ? `${id}-err` : undefined;
    const describedBy = [descId, errId].filter(Boolean).join(' ') || undefined;
    return (
        <div className={cn('flex flex-col gap-1.5', className)}>
            <label htmlFor={id} className="text-base font-bold text-heading">
                {label}
            </label>
            {children({ id, 'aria-describedby': describedBy, 'aria-invalid': error ? true : undefined })}
            {description ? (
                <p id={descId} className="text-sm text-muted">
                    {description}
                </p>
            ) : null}
            {error ? (
                <p id={errId} className="text-sm font-semibold text-danger-ink" role="alert">
                    {error}
                </p>
            ) : null}
        </div>
    );
}

export interface SettingRowProps {
    title: ReactNode;
    description?: ReactNode;
    /**
     * The control. Receives ids so the title labels it: `id` for a labelable element (input,
     * switch, select trigger); composite controls can use `titleId` with aria-labelledby.
     */
    control: (props: { id: string; 'aria-describedby'?: string }, ids: { titleId: string }) => ReactNode;
    /**
     * False when the control is not a single labelable element (a slider, a segmented strip): the
     * title is then plain text the control can point at with aria-labelledby, not a <label> whose
     * `for` matches nothing.
     */
    labelFor?: boolean;
    className?: string;
}

/** "Handle Mod Manager Download links ........ [switch]": text on the left, control on the right. */
export function SettingRow({ title, description, control, labelFor = true, className }: SettingRowProps) {
    const id = useId();
    const titleId = `${id}-title`;
    const descId = description ? `${id}-desc` : undefined;
    return (
        <div className={cn('flex items-center justify-between gap-6 py-2.5', className)}>
            <div className="min-w-0">
                {labelFor ? (
                    <label id={titleId} htmlFor={id} className="block text-base text-text">
                        {title}
                    </label>
                ) : (
                    <span id={titleId} className="block text-base text-text">
                        {title}
                    </span>
                )}
                {description ? (
                    <p id={descId} className="mt-0.5 text-sm text-muted">
                        {description}
                    </p>
                ) : null}
            </div>
            <div className="flex shrink-0 items-center">{control({ id, 'aria-describedby': descId }, { titleId })}</div>
        </div>
    );
}
