/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/settings/FontsSection.tsx
* 
* Renders the font settings controls and builds dropdown options with each name shown in its own font.
* 
*/
import { useState } from 'react';
import { FONT_PRESETS, TEXT_SIZES, fontStack } from '@shared/fonts';
import type { FontRole, TextSize } from '@shared/fonts';
import { SegTabs, Select, SettingRow } from '@/components/ui';
import type { SelectOption } from '@/components/ui';
import { useSettings, useUpdateSettings } from '@/data';
import { DEFAULT_FONTS, applyFonts } from '@/theme/fonts';
import type { FontSettings } from '@/theme/fonts';
import { useI18n } from '@/i18n';
import { SettingsPanel } from './GeneralSections';
import { afterPaint } from '@/lib/timing';

/** The dropdown options for a role, each name drawn in its own font. */
export function fontOptions(role: FontRole, sameLabel: string): SelectOption[] {
    const presets = FONT_PRESETS.map((preset) => ({
        value: preset.id,
        label: <span style={{ fontFamily: fontStack(preset.id, role) }}>{preset.label}</span>,
    }));
    return role === 'heading' ? [{ value: 'same', label: sameLabel }, ...presets] : presets;
}

/**
 * Settings → Customization → Fonts: text font, heading font (brand moments) and text size, from the
 * fonts that ship with the app. Picking applies at once through CSS variables (theme/fonts.ts)
 * and saves afterwards.
 */
export function FontsSection() {
    const { t } = useI18n();
    const appearance = useSettings().data?.appearance;
    const { update } = useUpdateSettings();
    // Local picks win until settings catch up, so the control moves on the click, not the save.
    // Once the saved settings match a pick it is dropped, so later changes (another window, a
    // reset) show again instead of being shadowed by an old pick.
    const [local, setLocal] = useState<Partial<FontSettings>>({});
    const caughtUp = appearance ? (Object.keys(local) as (keyof FontSettings)[]).filter((key) => local[key] === appearance[key]) : [];
    if (caughtUp.length > 0) {
        setLocal((prev) => {
            const next = { ...prev };
            for (const key of caughtUp) delete next[key];
            return next;
        });
    }
    const current: FontSettings = {
        textFont: local.textFont ?? appearance?.textFont ?? DEFAULT_FONTS.textFont,
        headingFont: local.headingFont ?? appearance?.headingFont ?? DEFAULT_FONTS.headingFont,
        textSize: local.textSize ?? appearance?.textSize ?? DEFAULT_FONTS.textSize,
    };

    const pick = (patch: Partial<FontSettings>) => {
        applyFonts({ ...current, ...patch });
        setLocal((prev) => ({ ...prev, ...patch }));
        afterPaint(() => update({ appearance: patch }));
    };

    return (
        <SettingsPanel id="fonts-title" title={t('settings.appearance.fonts')} description={t('settings.appearance.fontsDescription')}>
            <SettingRow
                title={t('settings.appearance.textFont')}
                description={t('settings.appearance.textFontHint')}
                control={(p) => <Select id={p.id} className="w-60" value={current.textFont} onValueChange={(textFont) => pick({ textFont })} options={fontOptions('text', '')} />}
            />
            <SettingRow
                title={t('settings.appearance.headingFont')}
                description={t('settings.appearance.headingFontHint')}
                control={(p) => (
                    <Select
                        id={p.id}
                        className="w-60"
                        value={current.headingFont}
                        onValueChange={(headingFont) => pick({ headingFont })}
                        options={fontOptions('heading', t('settings.appearance.fontSame'))}
                    />
                )}
            />
            <SettingRow
                title={t('settings.appearance.textSize')}
                description={t('settings.appearance.textSizeDescription')}
                labelFor={false}
                control={() => (
                    <SegTabs<TextSize>
                        size="sm"
                        aria-label={t('settings.appearance.textSize')}
                        className="w-60"
                        value={current.textSize}
                        onValueChange={(textSize) => pick({ textSize })}
                        items={TEXT_SIZES.map((value) => ({ value, label: t(`settings.appearance.textSizes.${value}`) }))}
                    />
                )}
            />
        </SettingsPanel>
    );
}
