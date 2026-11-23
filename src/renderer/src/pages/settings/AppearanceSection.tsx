import type { ReactNode } from 'react';
import { Select, SettingRow, Slider } from '@/components/ui';
import { GameArt } from '@/components/game/GameArt';
import { useActiveGame, useGameCatalog, useSettings, useUpdateSettings } from '@/data';
import { cn } from '@/lib/cn';
import { formatPercent } from '@/lib/format';
import { AUTO_THEME_ID, BACKGROUNDS, GALLERY_THEMES, backgroundUrl, getTheme } from '@/theme/registry';
import type { ThemeDefinition } from '@/theme/registry';
import { AVAILABLE_LOCALES, useI18n } from '@/i18n';
import { SettingsPanel } from './GeneralSections';

export function AppearanceSection() {
    const { t, locale } = useI18n();
    const settings = useSettings().data;
    const { update, preview } = useUpdateSettings();
    const { game } = useActiveGame();
    const catalog = useGameCatalog().data ?? [];
    const appearance = settings?.appearance;
    const current = appearance?.theme === AUTO_THEME_ID ? AUTO_THEME_ID : getTheme(appearance?.theme).id;

    const opacity = appearance?.backgroundOpacity ?? 0.35;
    const gameName = (key: string) => catalog.find((c) => c.key === key)?.name ?? key;

    const pickTheme = (id: string) => update({ appearance: { theme: id } });

    return (
        <div className="flex flex-col gap-[22px]">
            <SettingsPanel
                id="theme-title"
                title={t('settings.appearance.theme')}
                actions={<span className="text-sm text-muted">{t('settings.appearance.themeCount', { count: GALLERY_THEMES.length })}</span>}
                className="gap-2.5 pt-3.5 pb-4"
            >
                <div role="radiogroup" aria-labelledby="theme-title" className="grid grid-cols-[repeat(auto-fill,minmax(104px,1fr))] gap-x-3 gap-y-1">
                    <Swatch
                        theme={getTheme(AUTO_THEME_ID, game?.gameKey)}
                        label={t('settings.appearance.matchGame')}
                        selected={current === AUTO_THEME_ID}
                        onPick={() => pickTheme(AUTO_THEME_ID)}
                    />
                    {GALLERY_THEMES.map((theme) => (
                        <Swatch key={theme.id} theme={theme} label={theme.name} selected={theme.id === current} onPick={() => pickTheme(theme.id)} />
                    ))}
                </div>
            </SettingsPanel>

            <SettingsPanel id="background-title" title={t('settings.appearance.background')} description={t('settings.appearance.backgroundDescription')}>
                <div role="radiogroup" aria-labelledby="background-title" className="grid grid-cols-[repeat(auto-fill,minmax(124px,1fr))] gap-3.5">
                    <BackgroundTile selected={!appearance?.background} onSelect={() => update({ appearance: { background: null } })} label={t('settings.appearance.backgroundNone')}>
                        <span className="flex size-full items-center justify-center bg-inset px-2 text-center text-sm font-bold text-muted">
                            {t('settings.appearance.backgroundNone')}
                        </span>
                    </BackgroundTile>
                    {BACKGROUNDS.map((bg) => {
                        const url = backgroundUrl(bg.id, game?.gameKey ?? null);
                        const label = bg.gameKey ? `${gameName(bg.gameKey)} ${bg.index}` : t('settings.appearance.backgroundActive', { index: bg.index });
                        return (
                            <BackgroundTile key={bg.id} selected={appearance?.background === bg.id} onSelect={() => update({ appearance: { background: bg.id } })} label={label}>
                                {url ? (
                                    <img src={url} alt="" loading="lazy" className="size-full object-cover" draggable={false} />
                                ) : (
                                    <GameArt gameKey={null} name={label} className="size-full" />
                                )}
                            </BackgroundTile>
                        );
                    })}
                </div>
                <SettingRow
                    className="border-t-3 border-edge pt-3.5 pb-0"
                    title={t('settings.appearance.opacity')}
                    description={t('settings.appearance.opacityDescription')}
                    control={() => (
                        <div className="flex w-64 items-center gap-3">
                            <Slider
                                label={t('settings.appearance.opacity')}
                                valueText={formatPercent(opacity, locale)}
                                min={0}
                                max={1}
                                step={0.05}
                                value={opacity}
                                disabled={!appearance?.background}
                                onValueChange={(v) => preview({ appearance: { backgroundOpacity: v } })}
                                onValueCommit={(v) => update({ appearance: { backgroundOpacity: v } })}
                            />
                            <span className="w-11 text-right text-sm font-bold text-heading tabular">{formatPercent(opacity, locale)}</span>
                        </div>
                    )}
                />
            </SettingsPanel>

            <SettingsPanel id="language-title" title={t('settings.appearance.language')}>
                <SettingRow
                    className="py-0"
                    title={t('settings.appearance.languageDescription')}
                    control={(p) => (
                        <Select id={p.id} className="w-44" value={locale} onValueChange={(v) => update({ locale: v })} options={AVAILABLE_LOCALES.map((l) => ({ value: l.id, label: l.label }))} />
                    )}
                />
            </SettingsPanel>
        </div>
    );
}

/**
 * A theme as three stripes of its own tokens (body · pri · acc-hi), with its name underneath on
 * hover, focus and selection.
 */
function Swatch({ theme, selected, onPick, label }: { theme: ThemeDefinition; selected: boolean; onPick: () => void; label: string }) {
    return (
        <button
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={label}
            onClick={onPick}
            className="group flex min-w-0 flex-col items-stretch gap-1 rounded-[10px] focus-visible:outline-offset-2"
        >
            <span
                aria-hidden
                className={cn(
                    'flex h-[54px] overflow-hidden rounded-lg border-3 transition-[border-color,transform] duration-150',
                    selected ? 'border-heading' : 'border-edge group-hover:-translate-y-0.5 group-hover:border-muted',
                )}
            >
                <i className="flex-1" style={{ background: theme.tokens.body }} />
                <i className="flex-1" style={{ background: theme.tokens.pri }} />
                <i className="flex-1" style={{ background: theme.tokens['acc-hi'] }} />
            </span>
            <span
                aria-hidden
                className={cn(
                    'truncate text-center text-xs transition-opacity duration-150',
                    selected ? 'font-bold text-heading opacity-100' : 'text-muted opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100',
                )}
            >
                {label}
            </span>
        </button>
    );
}

function BackgroundTile({ selected, onSelect, label, children }: { selected: boolean; onSelect: () => void; label: string; children: ReactNode }) {
    return (
        <button
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={label}
            onClick={onSelect}
            className={cn(
                'umh-frame aspect-video transition-[box-shadow,filter] duration-150 hover:brightness-110 focus-visible:outline-offset-4',
                selected && 'shadow-[0_0_0_3px_var(--c-heading)]',
            )}
        >
            {children}
        </button>
    );
}
