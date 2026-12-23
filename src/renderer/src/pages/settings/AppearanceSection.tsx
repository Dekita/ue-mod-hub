/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/settings/AppearanceSection.tsx
* 
* Renders the Appearance settings section for choosing theme, fonts and text size.
* 
*/
import { memo, useCallback, useEffect, useMemo, useRef } from 'react';
import type { ReactNode } from 'react';
import type { GameDefinition, SettingsPatch } from '@shared/types';
import { useRadioGroup } from '@/components/ui';
import { useActiveGameDefinition,useGameCatalog, useSettings, useUpdateSettings } from '@/data';
import { cn } from '@/lib/cn';
import { AUTO_THEME_ID, DEFAULT_THEME_ID, applyTheme, gameTheme, gameThemes, getThemeById, normalizeThemeId, ownGameTheme, resolveTheme, themeStyle } from '@/theme/registry';
import type { GameThemeSource, ThemeDefinition } from '@/theme/registry';
import { useI18n } from '@/i18n';
import { BackdropSection } from './BackdropSection';
import { FontsSection } from './FontsSection';
import { SettingsPanel } from './GeneralSections';
import { afterPaint } from '@/lib/timing';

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

export function AppearanceSection() {
    const { t } = useI18n();
    const settings = useSettings().data;
    const { update } = useUpdateSettings();
    const definition = useActiveGameDefinition();
    const catalog = useGameCatalog().data;
    const selected = normalizeThemeId(settings?.appearance.theme);
    const choices = useMemo(() => gameThemes(catalog), [catalog]);

    const persist = useStableCallback((patch: SettingsPatch) => update(patch));
    const definitionRef = useRef(definition);
    const catalogRef = useRef(catalog);
    useEffect(() => {
        definitionRef.current = definition;
        catalogRef.current = catalog;
    });

    // Selecting is instant: write the colours on :root right away, persist after the paint.
    const pickTheme = useCallback(
        (id: string) => {
            applyTheme(resolveTheme(id, definitionRef.current, catalogRef.current));
            afterPaint(() => persist({ appearance: { theme: id } }));
        },
        [persist],
    );

    return (
        <div className="flex flex-col gap-[22px]">
            <SettingsPanel
                id="theme-title"
                title={t('settings.appearance.theme')}
                actions={<span className="text-sm text-muted">{t('settings.appearance.themeCount', { count: choices.length + 1 })}</span>}
                className="gap-4"
            >
                <ThemeGallery selected={selected} game={definition} choices={choices} onPick={pickTheme} />
            </SettingsPanel>

            <FontsSection />

            <BackdropSection />
        </div>
    );
}

// ───────────────────────────── themes ─────────────────────────────

type ThemeChoice = { id: string; game: GameThemeSource; theme: ThemeDefinition };

const ThemeGallery = memo(function ThemeGallery({
    selected,
    game,
    choices,
    onPick,
}: {
    selected: string;
    game: GameDefinition | null;
    choices: readonly ThemeChoice[];
    onPick: (id: string) => void;
}) {
    const { t } = useI18n();
    const match = gameTheme(game);
    const appTheme = getThemeById(DEFAULT_THEME_ID) ?? match;
    const matchSub = game
        ? ownGameTheme(game)
            ? t('settings.appearance.matchGameOwn', { game: game.name })
            : t('settings.appearance.matchGameUses', { theme: appTheme.name })
        : t('settings.appearance.matchGameHint');
    const group = useRadioGroup<HTMLDivElement>();

    return (
        <div role="radiogroup" aria-labelledby="theme-title" className="flex flex-col gap-5" {...group}>
            <ThemeGroupBlock title={t('settings.appearance.groups.match')}>
                <ThemeCard id={AUTO_THEME_ID} theme={match} label={t('settings.appearance.matchGame')} sublabel={matchSub} selected={selected === AUTO_THEME_ID} onPick={onPick} />
                <p className="col-span-full self-center text-sm text-muted min-[560px]:col-span-2 min-[560px]:col-start-2">{t('settings.appearance.matchGameExplain')}</p>
            </ThemeGroupBlock>
            {choices.length ? (
                <ThemeGroupBlock title={t('settings.appearance.groups.game')}>
                    {choices.map(({ id, game: owner, theme }) => (
                        <ThemeCard
                            key={id}
                            id={id}
                            theme={theme}
                            label={owner.name}
                            sublabel={theme.scheme === 'light' ? t('settings.appearance.lightScheme') : null}
                            selected={selected === id}
                            onPick={onPick}
                        />
                    ))}
                </ThemeGroupBlock>
            ) : null}
            <ThemeGroupBlock title={t('settings.appearance.groups.app')}>
                <ThemeCard id={DEFAULT_THEME_ID} theme={appTheme} label={appTheme.name} sublabel={t('settings.appearance.appThemeHint')} selected={selected === DEFAULT_THEME_ID} onPick={onPick} />
            </ThemeGroupBlock>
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
