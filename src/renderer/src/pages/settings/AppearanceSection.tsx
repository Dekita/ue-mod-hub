import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { GameDefinition, SettingsPatch } from '@shared/types';
import { Select, SettingRow, Slider } from '@/components/ui';
import { ArtThumb } from '@/components/game/ArtThumb';
import { useActiveGame, useActiveGameDefinition, useGameCatalog, useSettings, useUpdateSettings } from '@/data';
import { cn } from '@/lib/cn';
import { formatPercent } from '@/lib/format';
import { AUTO_THEME_ID, GALLERY_THEMES, applyTheme, gameTheme, getThemeById, parseBackgroundId, resolveTheme, themeGroup, themeStyle } from '@/theme/registry';
import type { ThemeDefinition, ThemeGroup } from '@/theme/registry';
import { previewBackdropAmount } from '@/theme/ThemeController';
import { AVAILABLE_LOCALES, useI18n } from '@/i18n';
import { FontsSection } from './FontsSection';
import { SettingsPanel } from './GeneralSections';

/** Gallery themes by group, computed once. */
const GROUPED: Record<ThemeGroup, ThemeDefinition[]> = { game: [], classic: [], more: [] };
for (const theme of GALLERY_THEMES) GROUPED[themeGroup(theme)].push(theme);
const GROUP_ORDER: readonly ThemeGroup[] = ['game', 'classic', 'more'];

/**
 * Keeps a callback's identity stable while always calling the latest version (so memoised
 * children don't re-render because a parent re-created a handler).
 */
function useStableCallback<A extends unknown[]>(fn: (...args: A) => void): (...args: A) => void {
    const ref = useRef(fn);
    useEffect(() => {
        ref.current = fn;
    });
    return useCallback((...args: A) => ref.current(...args), []);
}

/** Persists a settings patch after the browser has painted (the visible change is already applied). */
function afterPaint(fn: () => void) {
    requestAnimationFrame(() => setTimeout(fn, 0));
}

export function AppearanceSection() {
    const { t, locale } = useI18n();
    const settings = useSettings().data;
    const { update } = useUpdateSettings();
    const definition = useActiveGameDefinition();
    const appearance = settings?.appearance;
    const stored = appearance?.theme;
    const selected = stored === AUTO_THEME_ID ? AUTO_THEME_ID : (getThemeById(stored)?.id ?? resolveTheme(stored).id);

    const persist = useStableCallback((patch: SettingsPatch) => update(patch));
    const definitionRef = useRef(definition);
    useEffect(() => {
        definitionRef.current = definition;
    });

    // Selecting is instant: write the colours on :root right away, persist after the paint.
    const pickTheme = useCallback(
        (id: string) => {
            applyTheme(resolveTheme(id, definitionRef.current));
            afterPaint(() => persist({ appearance: { theme: id } }));
        },
        [persist],
    );

    return (
        <div className="flex flex-col gap-[22px]">
            <SettingsPanel
                id="theme-title"
                title={t('settings.appearance.theme')}
                actions={<span className="text-sm text-muted">{t('settings.appearance.themeCount', { count: GALLERY_THEMES.length })}</span>}
                className="gap-4"
            >
                <ThemeGallery selected={selected} game={definition} onPick={pickTheme} />
            </SettingsPanel>

            <FontsSection />

            <BackdropSection />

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

// ───────────────────────────── themes ─────────────────────────────

/** Which game each built-in palette was made for, from the catalog ("for Palworld"). */
function usePaletteOwners(): ReadonlyMap<string, string> {
    const catalog = useGameCatalog().data;
    return useMemo(() => {
        const owners = new Map<string, string>();
        for (const def of catalog ?? []) {
            if (def.defaultThemeId && !owners.has(def.defaultThemeId)) owners.set(def.defaultThemeId, def.name);
        }
        return owners;
    }, [catalog]);
}

const ThemeGallery = memo(function ThemeGallery({ selected, game, onPick }: { selected: string; game: GameDefinition | null; onPick: (id: string) => void }) {
    const { t } = useI18n();
    const owners = usePaletteOwners();
    const match = gameTheme(game);
    const matchSub = game
        ? match.source === 'game'
            ? t('settings.appearance.matchGameOwn', { game: game.name })
            : t('settings.appearance.matchGameUses', { theme: match.name })
        : t('settings.appearance.matchGameHint');

    return (
        <div role="radiogroup" aria-labelledby="theme-title" className="flex flex-col gap-5">
            <ThemeGroupBlock title={t('settings.appearance.groups.match')}>
                <ThemeCard id={AUTO_THEME_ID} theme={match} label={t('settings.appearance.matchGame')} sublabel={matchSub} selected={selected === AUTO_THEME_ID} onPick={onPick} />
                <p className="col-span-full self-center text-sm text-muted min-[560px]:col-span-2 min-[560px]:col-start-2">{t('settings.appearance.matchGameExplain')}</p>
            </ThemeGroupBlock>
            {GROUP_ORDER.map((group) => (
                <ThemeGroupBlock key={group} title={t(`settings.appearance.groups.${group}`)}>
                    {GROUPED[group].map((theme) => {
                        const owner = owners.get(theme.id);
                        const sub = owner ? t('settings.appearance.usedBy', { game: owner }) : theme.scheme === 'light' ? t('settings.appearance.lightScheme') : null;
                        return <ThemeCard key={theme.id} id={theme.id} theme={theme} label={theme.name} sublabel={sub} selected={selected === theme.id} onPick={onPick} />;
                    })}
                </ThemeGroupBlock>
            ))}
        </div>
    );
});

function ThemeGroupBlock({ title, children }: { title: string; children: ReactNode }) {
    return (
        <section className="flex flex-col gap-2.5">
            <h3 className="umh-label">{title}</h3>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(148px,1fr))] gap-x-4 gap-y-3.5">{children}</div>
        </section>
    );
}

/** A theme as a tiny app: title bar strip, nav, a panel with text lines, the accent and primary blocks. */
const ThemeMini = memo(function ThemeMini({ theme }: { theme: ThemeDefinition }) {
    return (
        <span aria-hidden style={themeStyle(theme)} className="grid aspect-[16/10] grid-rows-[13%_14%_1fr] overflow-hidden bg-body">
            <span className="flex items-center justify-between bg-bar px-[7%]">
                <i className="h-[3px] w-[34%] rounded-full bg-on-bar opacity-80" />
                <i className="h-[3px] w-[14%] rounded-full bg-on-bar opacity-60" />
            </span>
            <span className="flex items-center gap-[6%] border-b-2 border-edge bg-nav px-[7%]">
                <i className="h-[3px] w-[12%] rounded-full bg-acc-text" />
                <i className="h-[3px] w-[12%] rounded-full bg-muted" />
                <i className="h-[3px] w-[12%] rounded-full bg-muted" />
            </span>
            <span className="flex flex-col p-[6%]">
                <span className="flex flex-1 flex-col gap-[7%] rounded-[4px] border-2 border-edge bg-panel p-[6%]">
                    <i className="h-[5px] w-[55%] shrink-0 rounded-full bg-heading" />
                    <i className="h-[3px] w-[78%] shrink-0 rounded-full bg-muted" />
                    <span className="mt-auto flex gap-[6%]">
                        <i className="h-[11px] flex-[2] rounded-[3px] bg-acc shadow-[0_2px_0_var(--c-acc-lo)]" />
                        <i className="h-[11px] flex-1 rounded-[3px] bg-pri shadow-[0_2px_0_var(--c-edge2)]" />
                    </span>
                </span>
            </span>
        </span>
    );
});

const ThemeCard = memo(function ThemeCard({
    id,
    theme,
    label,
    sublabel,
    selected,
    onPick,
}: {
    id: string;
    theme: ThemeDefinition;
    label: string;
    sublabel: string | null;
    selected: boolean;
    onPick: (id: string) => void;
}) {
    const { t } = useI18n();
    return (
        <button
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onPick(id)}
            className="group flex min-w-0 flex-col gap-1.5 rounded-[10px] text-left focus-visible:outline-offset-3"
        >
            <span
                className={cn(
                    'relative block overflow-hidden rounded-lg border-3 transition-[border-color,transform] duration-150',
                    selected ? 'border-acc-text' : 'border-edge group-hover:-translate-y-0.5 group-hover:border-muted',
                )}
            >
                <ThemeMini theme={theme} />
                {selected ? (
                    <span className="absolute right-1 bottom-1 rounded-[4px] bg-acc-text px-1.5 py-px text-2xs font-bold text-body">{t('settings.appearance.selected')}</span>
                ) : null}
            </span>
            <span className="min-w-0 px-0.5">
                <span className={cn('block truncate text-sm leading-tight', selected ? 'font-bold text-heading' : 'font-medium text-text')}>{label}</span>
                <span className="block truncate text-xs text-muted">{sublabel ?? ' '}</span>
            </span>
        </button>
    );
});

// ─────────────────────────── backgrounds ───────────────────────────

function BackdropSection() {
    const { t, locale } = useI18n();
    const appearance = useSettings().data?.appearance;
    const { update } = useUpdateSettings();
    const catalog = useGameCatalog().data;
    const { game } = useActiveGame();
    const activeDef = catalog?.find((def) => def.key === game?.gameKey) ?? null;
    const current = appearance?.background ?? null;
    const others = (catalog ?? []).filter((def) => def.key !== activeDef?.key && def.art.backgrounds.length > 0);
    const parsed = parseBackgroundId(current);
    const [showOthers, setShowOthers] = useState(() => Boolean(parsed && parsed.owner !== 'active'));

    // The slider previews through a CSS variable (no re-render of the app) and saves on release.
    const saved = appearance?.backgroundOpacity ?? 0.35;
    const [drag, setDrag] = useState<number | null>(null);
    const strength = drag ?? saved;

    const pick = (id: string | null) => update({ appearance: { background: id } });

    return (
        <SettingsPanel id="background-title" title={t('settings.appearance.background')} description={t('settings.appearance.backgroundDescription')} className="gap-4">
            <div role="radiogroup" aria-labelledby="background-title" className="flex flex-col gap-4">
                <TileGrid>
                    <BackgroundTile selected={!current} onSelect={() => pick(null)} label={t('settings.appearance.backgroundNone')}>
                        <span className="grid size-full place-items-center bg-inset px-2 text-center text-sm font-bold text-muted">{t('settings.appearance.backgroundNone')}</span>
                    </BackgroundTile>
                    {activeDef && activeDef.art.backgrounds.length > 0 ? (
                        activeDef.art.backgrounds.map((url, i) => {
                            const id = `active:${i + 1}`;
                            return (
                                <BackgroundTile key={id} selected={current === id} onSelect={() => pick(id)} label={`${activeDef.name} ${i + 1}`} caption={t('settings.appearance.backgroundActive', { index: i + 1 })}>
                                    <ArtThumb url={url} className="size-full" />
                                </BackgroundTile>
                            );
                        })
                    ) : game ? (
                        <p className="col-span-2 self-center text-sm text-muted">{t('settings.appearance.backgroundNoArt', { game: game.name })}</p>
                    ) : null}
                </TileGrid>

                {others.length > 0 ? (
                    <div className="flex flex-col gap-3">
                        <button
                            type="button"
                            aria-expanded={showOthers}
                            aria-controls="background-others"
                            onClick={() => setShowOthers((v) => !v)}
                            className="flex items-center gap-2 self-start rounded-md text-sm font-bold text-acc-text hover:underline"
                        >
                            <svg viewBox="0 0 12 12" className={cn('size-3 transition-transform duration-150', showOthers && 'rotate-90')} fill="currentColor" aria-hidden>
                                <path d="M4 2l5 4-5 4z" />
                            </svg>
                            {t('settings.appearance.backgroundOtherGames', { count: others.length })}
                        </button>
                        {showOthers ? (
                            <div id="background-others" className="flex animate-fade-in flex-col gap-3.5">
                                {others.map((def) => (
                                    <div key={def.key} className="flex flex-col gap-1.5">
                                        <h4 className="text-xs font-bold text-muted">{def.name}</h4>
                                        <TileGrid>
                                            {def.art.backgrounds.map((url, i) => {
                                                const id = `${def.key}:${i + 1}`;
                                                return (
                                                    <BackgroundTile key={id} selected={current === id} onSelect={() => pick(id)} label={`${def.name} ${i + 1}`}>
                                                        <ArtThumb url={url} className="size-full" />
                                                    </BackgroundTile>
                                                );
                                            })}
                                        </TileGrid>
                                    </div>
                                ))}
                            </div>
                        ) : null}
                    </div>
                ) : null}
            </div>

            <SettingRow
                className="flex-wrap border-t-3 border-edge pt-3.5 pb-0"
                title={t('settings.appearance.opacity')}
                description={t('settings.appearance.opacityDescription')}
                control={() => (
                    <div className="flex w-[min(16rem,70vw)] items-center gap-3">
                        <Slider
                            label={t('settings.appearance.opacity')}
                            valueText={formatPercent(strength, locale)}
                            min={0}
                            max={1}
                            step={0.05}
                            value={strength}
                            disabled={!current}
                            onValueChange={(v) => {
                                setDrag(v);
                                previewBackdropAmount(v);
                            }}
                            onValueCommit={(v) => {
                                setDrag(null);
                                update({ appearance: { backgroundOpacity: v } });
                            }}
                        />
                        <span className="w-11 text-right text-sm font-bold text-heading tabular">{formatPercent(strength, locale)}</span>
                    </div>
                )}
            />
        </SettingsPanel>
    );
}

function TileGrid({ children }: { children: ReactNode }) {
    return <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3.5">{children}</div>;
}

function BackgroundTile({ selected, onSelect, label, caption, children }: { selected: boolean; onSelect: () => void; label: string; caption?: string; children: ReactNode }) {
    return (
        <button type="button" role="radio" aria-checked={selected} aria-label={label} onClick={onSelect} className="group flex min-w-0 flex-col gap-1.5 text-left focus-visible:outline-offset-4">
            <span
                className={cn(
                    'umh-frame relative aspect-video w-full transition-[box-shadow,filter] duration-150 group-hover:brightness-110',
                    selected && 'shadow-[0_0_0_3px_var(--c-acc-text)]',
                )}
            >
                {children}
            </span>
            {caption ? <span className={cn('truncate px-0.5 text-xs', selected ? 'font-bold text-heading' : 'text-muted')}>{caption}</span> : null}
        </button>
    );
}
