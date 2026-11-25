import { useId, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { MAX_CUSTOM_FONT_LENGTH, TEXT_SIZES, customFontChoice, fontPresetsFor, fontStack, normalizeCustomFontName, parseFontChoice } from '@shared/fonts';
import type { FontRole, TextSize } from '@shared/fonts';
import { BlockButton, Input, SegTabs, SettingRow } from '@/components/ui';
import { useActiveGame, useSettings, useUpdateSettings } from '@/data';
import { cn } from '@/lib/cn';
import { DEFAULT_FONTS, applyFonts, isFontInstalled } from '@/theme/fonts';
import type { FontSettings } from '@/theme/fonts';
import { useI18n } from '@/i18n';
import { SettingsPanel } from './GeneralSections';

/** Persists after the browser has painted (the change is already on screen). */
function afterPaint(fn: () => void) {
    requestAnimationFrame(() => setTimeout(fn, 0));
}

/**
 * Settings → Look & Feel → Fonts: text font, heading font (brand moments) and text size.
 * Picking applies at once through CSS variables (theme/fonts.ts) and saves afterwards.
 */
export function FontsSection() {
    const { t } = useI18n();
    const appearance = useSettings().data?.appearance;
    const { update } = useUpdateSettings();
    const { game } = useActiveGame();
    // Local picks win until settings catch up, so the selection moves on the click, not the save.
    const [local, setLocal] = useState<Partial<FontSettings>>({});
    const current: FontSettings = {
        textFont: local.textFont ?? appearance?.textFont ?? DEFAULT_FONTS.textFont,
        headingFont: local.headingFont ?? appearance?.headingFont ?? DEFAULT_FONTS.headingFont,
        textSize: local.textSize ?? appearance?.textSize ?? DEFAULT_FONTS.textSize,
    };
    const currentRef = useRef(current);
    currentRef.current = current;

    const pick = (patch: Partial<FontSettings>) => {
        applyFonts({ ...currentRef.current, ...patch });
        setLocal((prev) => ({ ...prev, ...patch }));
        afterPaint(() => update({ appearance: patch }));
    };

    const sample = t('settings.appearance.fontSample', { game: game?.name ?? t('settings.appearance.fontSampleGame') });

    return (
        <SettingsPanel id="fonts-title" title={t('settings.appearance.fonts')} description={t('settings.appearance.fontsDescription')} className="gap-5">
            <FontPicker role="text" value={current.textFont} sample={sample} onPick={(textFont) => pick({ textFont })} />
            <FontPicker role="heading" value={current.headingFont} sample={t('app.name')} onPick={(headingFont) => pick({ headingFont })} />
            <SettingRow
                className="flex-wrap border-t-3 border-edge pt-3.5 pb-0"
                title={t('settings.appearance.textSize')}
                description={t('settings.appearance.textSizeDescription')}
                control={() => (
                    <SegTabs<TextSize>
                        size="sm"
                        aria-label={t('settings.appearance.textSize')}
                        className="w-[min(18rem,70vw)]"
                        value={current.textSize}
                        onValueChange={(textSize) => pick({ textSize })}
                        items={TEXT_SIZES.map((value) => ({ value, label: t(`settings.appearance.textSizes.${value}`) }))}
                    />
                )}
            />
        </SettingsPanel>
    );
}

interface FontPickerProps {
    role: FontRole;
    value: string;
    /** Shown in each tile, in that tile's font. */
    sample: string;
    onPick: (value: string) => void;
}

/** One font choice as a radio group of tiles, each drawn in its own font, plus "Custom…". */
export function FontPicker({ role, value, sample, onPick }: FontPickerProps) {
    const { t } = useI18n();
    const titleId = useId();
    const inputId = useId();
    const statusId = useId();
    // Installed families are checked once per mount; missing ones are not offered.
    const presets = useMemo(() => fontPresetsFor(role).filter((p) => p.bundled || p.id === 'system' || p.families.every(isFontInstalled)), [role]);
    const parsed = parseFontChoice(value, role);
    const savedCustom = parsed?.kind === 'custom' ? parsed.name : '';
    const [customOpen, setCustomOpen] = useState(Boolean(savedCustom));
    const [draft, setDraft] = useState(savedCustom);
    const inputRef = useRef<HTMLInputElement>(null);

    const heading = role === 'heading';
    const tileFont = (choice: string): CSSProperties => ({ fontFamily: fontStack(choice, role) });
    const draftName = normalizeCustomFontName(draft);
    const draftInvalid = draft.trim() !== '' && !draftName;
    const shownName = draftName ?? savedCustom;
    const status = draftInvalid
        ? { tone: 'danger', text: t('settings.appearance.fontCustomInvalid', { max: MAX_CUSTOM_FONT_LENGTH }) }
        : shownName
          ? isFontInstalled(shownName)
              ? { tone: 'muted', text: t('settings.appearance.fontCustomFound') }
              : { tone: 'warning', text: t('settings.appearance.fontCustomMissing') }
          : null;

    const applyCustom = () => {
        if (draftName) onPick(customFontChoice(draftName));
    };

    return (
        <section aria-labelledby={titleId} className="flex flex-col gap-2.5">
            <div>
                <h3 id={titleId} className="umh-label">
                    {heading ? t('settings.appearance.headingFont') : t('settings.appearance.textFont')}
                </h3>
                <p className="text-sm text-muted">{heading ? t('settings.appearance.headingFontHint') : t('settings.appearance.textFontHint')}</p>
            </div>
            <div role="radiogroup" aria-labelledby={titleId} className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,240px),1fr))] gap-3">
                {heading ? (
                    <FontTile label={t('settings.appearance.fontSame')} sample={sample} heading style={{ fontFamily: 'var(--font-text)' }} selected={value === 'same'} onSelect={() => onPick('same')} />
                ) : null}
                {presets.map((preset) => (
                    <FontTile
                        key={preset.id}
                        label={preset.label || t('settings.appearance.fontSystem')}
                        hint={preset.bundled ? t('settings.appearance.fontBundled') : preset.id === 'system' ? t('settings.appearance.fontSystemHint') : undefined}
                        sample={sample}
                        heading={heading}
                        style={tileFont(preset.id)}
                        selected={value === preset.id}
                        onSelect={() => onPick(preset.id)}
                    />
                ))}
                <FontTile
                    label={savedCustom || t('settings.appearance.fontCustom')}
                    hint={savedCustom ? t('settings.appearance.fontCustom') : t('settings.appearance.fontCustomHint')}
                    sample={sample}
                    heading={heading}
                    style={savedCustom ? tileFont(value) : undefined}
                    selected={parsed?.kind === 'custom'}
                    onSelect={() => {
                        setCustomOpen(true);
                        if (draftName) onPick(customFontChoice(draftName));
                        requestAnimationFrame(() => inputRef.current?.focus());
                    }}
                />
            </div>
            {customOpen ? (
                <div className="flex flex-col gap-1.5">
                    <label htmlFor={inputId} className="text-sm font-bold text-heading">
                        {t('settings.appearance.fontCustomLabel')}
                    </label>
                    <div className="flex max-w-xl gap-3">
                        <Input
                            ref={inputRef}
                            id={inputId}
                            value={draft}
                            maxLength={MAX_CUSTOM_FONT_LENGTH + 10}
                            spellCheck={false}
                            autoComplete="off"
                            placeholder={t('settings.appearance.fontCustomPlaceholder')}
                            invalid={draftInvalid}
                            aria-describedby={status ? statusId : undefined}
                            containerClassName="flex-1"
                            onChange={(e) => setDraft(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') applyCustom();
                            }}
                        />
                        <BlockButton size="sm" variant="primary" title={t('settings.appearance.fontCustomUse')} disabled={!draftName || customFontChoice(draftName) === value} onClick={applyCustom} />
                    </div>
                    {status ? (
                        <p
                            id={statusId}
                            role={status.tone === 'danger' ? 'alert' : undefined}
                            aria-live="polite"
                            className={cn('text-sm', status.tone === 'danger' ? 'font-semibold text-danger-ink' : status.tone === 'warning' ? 'font-semibold text-warning-ink' : 'text-muted')}
                        >
                            {status.text}
                        </p>
                    ) : null}
                </div>
            ) : null}
        </section>
    );
}

interface FontTileProps {
    label: ReactNode;
    hint?: ReactNode;
    sample: string;
    heading?: boolean;
    /** The tile's font (label and sample are drawn in it). */
    style?: CSSProperties;
    selected: boolean;
    onSelect: () => void;
}

/** A font as a tile drawn in that font: its name, a sample line, and a muted note. Same states as theme cards. */
function FontTile({ label, hint, sample, heading, style, selected, onSelect }: FontTileProps) {
    const { t } = useI18n();
    return (
        <button
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={onSelect}
            className={cn(
                'group relative flex min-w-0 flex-col gap-1 rounded-lg border-3 bg-inset px-3.5 py-3 text-left transition-[border-color,transform] duration-150',
                selected ? 'border-acc-text' : 'border-edge hover:-translate-y-0.5 hover:border-muted',
            )}
        >
            <span style={style} className={cn('block truncate text-base leading-tight', selected ? 'font-bold text-heading' : 'font-semibold text-text')}>
                {label}
            </span>
            <span style={style} className={cn('text-heading', heading ? 'truncate text-lg leading-snug font-black uppercase' : 'line-clamp-2 min-h-[2lh] text-sm')}>
                {sample}
            </span>
            <span className={cn('block truncate text-xs text-muted', selected && 'pr-16')}>{hint ?? ' '}</span>
            {selected ? <span className="absolute right-2 bottom-2 rounded-[4px] bg-acc-text px-1.5 py-px text-2xs font-bold text-body">{t('settings.appearance.selected')}</span> : null}
        </button>
    );
}
