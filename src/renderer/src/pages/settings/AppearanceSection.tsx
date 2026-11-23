import { useState } from 'react';
import type { ReactNode } from 'react';
import { Check, ChevronDown, ImageOff, Sun } from 'lucide-react';
import { Card, CardBody, CardHeader, Select, SettingRow, Slider } from '@/components/ui';
import { GameArt } from '@/components/game/GameArt';
import { useActiveGame, useGameCatalog, useSettings, useUpdateSettings } from '@/data';
import { cn } from '@/lib/cn';
import { formatPercent } from '@/lib/format';
import { AUTO_THEME_ID, BACKGROUNDS, GALLERY_THEMES, backgroundUrl, getTheme, themeStyle } from '@/theme/registry';
import type { ThemeDefinition } from '@/theme/registry';
import { AVAILABLE_LOCALES, useI18n } from '@/i18n';

export function AppearanceSection() {
    const { t, locale } = useI18n();
    const settings = useSettings().data;
    const { update, preview } = useUpdateSettings();
    const { game } = useActiveGame();
    const catalog = useGameCatalog().data ?? [];
    const [showMore, setShowMore] = useState(false);
    const appearance = settings?.appearance;
    const current = appearance?.theme === AUTO_THEME_ID ? AUTO_THEME_ID : getTheme(appearance?.theme).id;
    const featured = GALLERY_THEMES.filter((th) => th.featured);
    const more = GALLERY_THEMES.filter((th) => !th.featured);

    const opacity = appearance?.backgroundOpacity ?? 0.35;
    const gameName = (key: string) => catalog.find((c) => c.key === key)?.name ?? key;

    const pickTheme = (id: string) => update({ appearance: { theme: id } });

    return (
        <div className="flex flex-col gap-4">
            <Card>
                <CardHeader title={t('settings.appearance.theme')} description={t('settings.appearance.themeDescription')} />
                <CardBody>
                    <ThemeGrid themes={featured} current={current} onPick={pickTheme} autoTheme={getTheme(AUTO_THEME_ID, game?.gameKey)} />
                    <button
                        type="button"
                        onClick={() => setShowMore((v) => !v)}
                        aria-expanded={showMore}
                        className="mt-4 flex items-center gap-2 text-sm font-medium text-fg-muted hover:text-fg focus-visible:outline-2 focus-visible:outline-focus"
                    >
                        <ChevronDown className={cn('size-4 transition-transform', showMore && 'rotate-180')} aria-hidden />
                        {t('settings.appearance.moreThemes')} ({more.length})
                    </button>
                    {showMore || more.some((th) => th.id === current) ? <ThemeGrid themes={more} current={current} onPick={pickTheme} className="mt-3" /> : null}
                </CardBody>
            </Card>

            <Card>
                <CardHeader title={t('settings.appearance.background')} description={t('settings.appearance.backgroundDescription')} />
                <CardBody>
                    <div role="radiogroup" aria-label={t('settings.appearance.background')} className="grid grid-cols-[repeat(auto-fill,minmax(112px,1fr))] gap-2">
                        <BackgroundTile selected={!appearance?.background} onSelect={() => update({ appearance: { background: null } })} label={t('settings.appearance.backgroundNone')}>
                            <div className="flex size-full items-center justify-center bg-surface-0 text-fg-subtle">
                                <ImageOff className="size-5" aria-hidden />
                            </div>
                        </BackgroundTile>
                        {BACKGROUNDS.map((bg) => {
                            const url = backgroundUrl(bg.id, game?.gameKey ?? null);
                            const label = bg.gameKey ? `${gameName(bg.gameKey)} ${bg.index}` : t('settings.appearance.backgroundActive', { index: bg.index });
                            return (
                                <BackgroundTile key={bg.id} selected={appearance?.background === bg.id} onSelect={() => update({ appearance: { background: bg.id } })} label={label} badge={bg.gameKey ? undefined : t('common.active')}>
                                    {url ? (
                                        <img src={url} alt="" loading="lazy" className="size-full object-cover" draggable={false} />
                                    ) : (
                                        <GameArt gameKey={null} name={label} className="size-full" />
                                    )}
                                </BackgroundTile>
                            );
                        })}
                    </div>
                    <div className="mt-4 border-t border-line pt-2">
                        <SettingRow
                            title={t('settings.appearance.opacity')}
                            description={t('settings.appearance.opacityDescription')}
                            control={() => (
                                <div className="flex w-56 items-center gap-3">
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
                                    <span className="w-10 text-right text-xs text-fg-muted tabular">{formatPercent(opacity, locale)}</span>
                                </div>
                            )}
                        />
                    </div>
                </CardBody>
            </Card>

            <Card>
                <CardBody className="pt-2">
                    <SettingRow
                        title={t('settings.appearance.language')}
                        description={t('settings.appearance.languageDescription')}
                        control={(p) => (
                            <Select id={p.id} className="w-44" value={locale} onValueChange={(v) => update({ locale: v })} options={AVAILABLE_LOCALES.map((l) => ({ value: l.id, label: l.label }))} />
                        )}
                    />
                </CardBody>
            </Card>
        </div>
    );
}

function ThemeGrid({
    themes,
    current,
    onPick,
    className,
    autoTheme,
}: {
    themes: readonly ThemeDefinition[];
    current: string;
    onPick: (id: string) => void;
    className?: string;
    /** When given, a first "Match my game" card previewing the theme it currently resolves to. */
    autoTheme?: ThemeDefinition;
}) {
    const { t } = useI18n();
    return (
        <div role="radiogroup" aria-label={t('settings.appearance.theme')} className={cn('grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3', className)}>
            {autoTheme ? (
                <ThemeCard theme={autoTheme} label={t('settings.appearance.matchGame')} selected={current === AUTO_THEME_ID} onPick={() => onPick(AUTO_THEME_ID)} />
            ) : null}
            {themes.map((theme) => (
                <ThemeCard key={theme.id} theme={theme} selected={theme.id === current} onPick={() => onPick(theme.id)} />
            ))}
        </div>
    );
}

/** A miniature of the app painted with the theme's own tokens (scoped CSS variables). */
function ThemeCard({ theme, selected, onPick, label }: { theme: ThemeDefinition; selected: boolean; onPick: () => void; label?: string }) {
    const { t } = useI18n();
    return (
        <button
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={onPick}
            style={themeStyle(theme)}
            className={cn(
                'group overflow-hidden rounded-lg border-2 text-left transition-[border-color,transform] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
                selected ? 'border-primary-ink' : 'border-line hover:-translate-y-0.5 hover:border-line-strong',
            )}
        >
            <div className="flex h-[72px] bg-surface-0" aria-hidden>
                <div className="flex w-9 flex-col gap-1 bg-surface-1 p-1.5">
                    <div className="h-3 rounded-sm bg-primary" />
                    <div className="h-1.5 rounded-sm bg-surface-3" />
                    <div className="h-1.5 rounded-sm bg-surface-3" />
                    <div className="h-1.5 rounded-sm bg-surface-3" />
                </div>
                <div className="flex flex-1 flex-col gap-1.5 p-2">
                    <div className="h-2 w-3/4 rounded-sm bg-fg/80" />
                    <div className="h-1.5 w-1/2 rounded-sm bg-fg-muted/60" />
                    <div className="mt-auto flex gap-1">
                        <span className="h-3 w-7 rounded-sm bg-primary" />
                        <span className="h-3 w-5 rounded-sm bg-secondary" />
                        <span className="size-3 rounded-full bg-success" />
                        <span className="size-3 rounded-full bg-warning" />
                        <span className="size-3 rounded-full bg-danger" />
                    </div>
                </div>
            </div>
            <div className="flex items-center gap-1.5 bg-surface-2 px-2.5 py-1.5">
                <span className="min-w-0 flex-1 truncate text-xs font-medium text-fg">{label ?? theme.name}</span>
                {theme.scheme === 'light' ? <Sun className="size-3 text-fg-muted" aria-label={t('settings.appearance.light')} /> : null}
                {selected ? <Check className="size-3.5 text-primary-ink" aria-label={t('settings.appearance.current')} /> : null}
            </div>
        </button>
    );
}

function BackgroundTile({ selected, onSelect, label, badge, children }: { selected: boolean; onSelect: () => void; label: string; badge?: string; children: ReactNode }) {
    return (
        <button
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={label}
            title={label}
            onClick={onSelect}
            className={cn(
                'relative aspect-video overflow-hidden rounded-md border-2 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
                selected ? 'border-primary-ink' : 'border-transparent hover:border-line-strong',
            )}
        >
            {children}
            {badge ? <span className="absolute top-1 left-1 rounded bg-black/70 px-1 text-2xs font-medium text-white">{badge}</span> : null}
            {selected ? (
                <span className="absolute right-1 bottom-1 flex size-4 items-center justify-center rounded-full bg-primary text-on-primary">
                    <Check className="size-3" aria-hidden />
                </span>
            ) : null}
        </button>
    );
}
