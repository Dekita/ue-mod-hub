import { GENERATED_THEMES } from './themes.generated';
import { THEME_TOKENS } from './types';
import type { ThemeDefinition } from './types';

export type { ThemeDefinition, ThemeToken } from './types';

export const DEFAULT_THEME_ID = 'modhub';

export const THEMES: readonly ThemeDefinition[] = GENERATED_THEMES;
const BY_ID = new Map(THEMES.map((theme) => [theme.id, theme]));

/** Themes shown in the gallery (aliases hidden). */
export const GALLERY_THEMES = THEMES.filter((theme) => !theme.aliasOf);

export function getTheme(id: string | null | undefined): ThemeDefinition {
    const theme = (id && BY_ID.get(id)) || BY_ID.get(DEFAULT_THEME_ID);
    if (!theme) throw new Error('default theme missing');
    return theme;
}

/** CSS custom properties for a theme, usable as an inline `style` to scope a preview. */
export function themeStyle(theme: ThemeDefinition): Record<string, string> {
    const style: Record<string, string> = {};
    for (const token of THEME_TOKENS) style[`--c-${token}`] = theme.tokens[token];
    return style;
}

const LAST_THEME_KEY = 'umh.lastTheme';

/** Applies a theme to :root. Remembers it locally so the next start paints in the right colours. */
export function applyTheme(id: string | null | undefined): ThemeDefinition {
    const theme = getTheme(id);
    const root = document.documentElement;
    for (const token of THEME_TOKENS) root.style.setProperty(`--c-${token}`, theme.tokens[token]);
    root.style.colorScheme = theme.scheme;
    root.dataset.theme = theme.id;
    root.dataset.scheme = theme.scheme;
    try {
        localStorage.setItem(LAST_THEME_KEY, theme.id);
    } catch {
        /* storage unavailable: not important */
    }
    return theme;
}

export function lastAppliedThemeId(): string | null {
    try {
        return localStorage.getItem(LAST_THEME_KEY);
    } catch {
        return null;
    }
}

// ───────────────────────────── backgrounds ─────────────────────────────

/** Game artwork folders bundled under public/img/<gameKey>/. */
export const GAME_ART_KEYS = [
    'palworld',
    'ff7remake',
    'ff7rebirth',
    'hogwarts-legacy',
    'black-myth-wukong',
    'lockdown-protocol',
    'orcs-must-die-3',
    'orcs-must-die-deathtrap',
    'stellar-blade',
    'tekken8',
    'the-killing-antidote',
    'mgs-delta',
] as const;

/** Games that have bg1..bg3 wallpapers. */
const WALLPAPER_KEYS = GAME_ART_KEYS.filter((key) => key !== 'lockdown-protocol' && key !== 'orcs-must-die-deathtrap');

export interface BackgroundOption {
    /** Stored in settings.appearance.background. */
    id: string;
    /** Game key the image belongs to, or null for "follow active game". */
    gameKey: string | null;
    index: 1 | 2 | 3;
}

/**
 * Background ids:
 *  - `active:<n>`      wallpaper n of whichever game is active (follows game switches)
 *  - `<gameKey>:<n>`   a fixed wallpaper
 */
export const BACKGROUNDS: readonly BackgroundOption[] = [
    ...([1, 2, 3] as const).map((index) => ({ id: `active:${index}`, gameKey: null, index })),
    ...WALLPAPER_KEYS.flatMap((gameKey) => ([1, 2, 3] as const).map((index) => ({ id: `${gameKey}:${index}`, gameKey, index }))),
];

function hasArt(gameKey: string): gameKey is (typeof GAME_ART_KEYS)[number] {
    return (GAME_ART_KEYS as readonly string[]).includes(gameKey);
}

/** URL of a wallpaper for a background id, or null when none applies. */
export function backgroundUrl(id: string | null, activeGameKey: string | null): string | null {
    if (!id) return null;
    const match = /^([a-z0-9-]+):([123])$/.exec(id);
    if (!match) return null;
    const [, owner, index] = match;
    const gameKey = owner === 'active' ? activeGameKey : owner;
    if (!gameKey || !(WALLPAPER_KEYS as readonly string[]).includes(gameKey)) return null;
    return `img/${gameKey}/bg${index}.webp`;
}

/** Key art (16:9, includes the game logo) for a game key, or null for unknown/custom games. */
export function gameArtUrl(gameKey: string | null | undefined): string | null {
    return gameKey && hasArt(gameKey) ? `img/${gameKey}/game-logo.webp` : null;
}
