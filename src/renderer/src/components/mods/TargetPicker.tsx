/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/mods/TargetPicker.tsx
* 
* Shows where a local archive installs to, with a radio list of every install target to choose from.
* 
*/
import { useId } from 'react';
import { RadioGroup } from 'radix-ui';
import type { InstallTarget } from '@shared/types';
import { BlockButton, Inset, Spinner } from '@/components/ui';
import { cn } from '@/lib/cn';
import { useI18n } from '@/i18n';
import { INSTALL_TARGETS, targetDescription, targetLabel, targetPathHint } from './targets';
import type { ResolvedTarget } from './targets';

export interface TargetPickerProps {
    value: InstallTarget;
    /** What the current choice resolves to (from the preview). */
    resolved: ResolvedTarget;
    /** Targets to offer (default: all). The DNA folders only make sense when the game supports DNA. */
    targets?: readonly InstallTarget[];
    choosing: boolean;
    onChoosingChange: (choosing: boolean) => void;
    onChange: (target: InstallTarget) => void;
    busy?: boolean;
    disabled?: boolean;
}

/** Shows where the archive goes; "Choose location" opens every target with a one-line explanation. */
export function TargetPicker({ value, resolved, targets = INSTALL_TARGETS, choosing, onChoosingChange, onChange, busy, disabled }: TargetPickerProps) {
    const { t } = useI18n();
    const labelId = useId();
    const shown: ResolvedTarget = value === 'auto' ? resolved : value;
    return (
        <div className="flex flex-col gap-2" data-testid="target-picker">
            <div className="flex items-center justify-between gap-3">
                <span id={labelId} className="font-bold text-heading">
                    {t('mods.local.target')}
                </span>
                {busy ? <Spinner size="xs" className="text-muted" /> : null}
            </div>
            {!choosing ? (
                <Inset className="flex items-center gap-3 py-2 pr-2 pl-3.5">
                    <div className="min-w-0 flex-1">
                        <p className="font-bold text-heading" data-testid="target-current">
                            {value === 'auto' ? t('mods.local.autoResolves', { target: targetLabel(t, resolved) }) : targetLabel(t, value)}
                        </p>
                        <p className="truncate text-sm text-muted">
                            {targetDescription(t, shown)}
                            {targetPathHint(shown) ? <span className="ml-1.5 font-mono text-xs">{targetPathHint(shown)}</span> : null}
                        </p>
                    </div>
                    <BlockButton size="xs" title={t('mods.local.change')} onClick={() => onChoosingChange(true)} disabled={disabled} />
                </Inset>
            ) : (
                <RadioGroup.Root
                    value={value}
                    onValueChange={(v) => onChange(v as InstallTarget)}
                    aria-labelledby={labelId}
                    disabled={disabled}
                    className="grid grid-cols-2 gap-2 max-[700px]:grid-cols-1"
                >
                    {targets.map((target) => {
                        const hint = target === 'auto' ? targetLabel(t, resolved) : targetPathHint(target);
                        return (
                            <RadioGroup.Item
                                key={target}
                                value={target}
                                className={cn(
                                    'umh-inset flex items-start gap-2.5 px-3 py-2 text-left transition-colors duration-150',
                                    'hover:border-[color-mix(in_oklab,var(--c-edge),var(--c-muted)_25%)] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-acc-text',
                                    'data-[state=checked]:border-pri-hi data-[state=checked]:bg-pri data-[state=checked]:[&_span]:text-on-pri',
                                    target === 'auto' && 'col-span-full',
                                )}
                            >
                                <span className="mt-1 flex size-4 shrink-0 items-center justify-center rounded-full border-3 border-edge bg-edge2" aria-hidden>
                                    <RadioGroup.Indicator className="size-1.5 rounded-full bg-white" />
                                </span>
                                <span className="min-w-0 flex-1">
                                    <span className="flex items-baseline gap-2">
                                        <span className="font-bold text-heading">{targetLabel(t, target)}</span>
                                        {target === 'auto' ? <span className="text-sm text-acc-text">→ {hint}</span> : null}
                                    </span>
                                    <span className="block text-sm text-muted">{targetDescription(t, target)}</span>
                                    {target !== 'auto' && hint ? <span className="block truncate font-mono text-xs text-muted">{hint}</span> : null}
                                </span>
                            </RadioGroup.Item>
                        );
                    })}
                </RadioGroup.Root>
            )}
            {choosing ? (
                <div className="flex justify-end">
                    <BlockButton size="xs" title={t('common.done')} onClick={() => onChoosingChange(false)} />
                </div>
            ) : null}
        </div>
    );
}
