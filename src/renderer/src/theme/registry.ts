import type { GameDefinition } from '@shared/types';
import { deriveTokens, normalizeThemeVars } from './derive';
import { GENERATED_THEMES } from './themes.generated';
import { LEGACY_TOKEN_ALIASES, THEME_TOKENS } from './types';
import type { ThemeDefinition, ThemeToken } from './types';

export type { ThemeDefinition, ThemeToken } from './types';

/** Stored theme id meaning "use the theme that belongs to the active game". */
export const AUTO_THEME_ID = 'auto';
/** The app's own theme: the only built-in one, and the fallback for games without a theme.css. */
export const DEFAULT_THEME_ID = 'modhub';

export const THEMES: readonly ThemeDefinition[] = GENERATED_THEMES;
const BY_ID = new Map(THEMES.map((theme) => [theme.id, theme]));

const defaultTheme = (): ThemeDefinition => {
    const theme = BY_ID.get(DEFAULT_THEME_ID);
    if (!theme) throw new Error('default theme missing');
    return theme;
};

/** A built-in theme by id (only the app's own today). */
export function getThemeById(id: string | null | undefined): ThemeDefinition | null {
    return (id && BY_ID.get(id)) || null;
}

/** Stored id of a game's theme (its config folder's theme.css). */
export const gameThemeId = (gameKey: string) => `game:${gameKey}`;
const GAME_THEME_ID = /^game:([a-z0-9][a-z0-9-]{0,39})$/;

/**
 * Theme ids from before game themes moved into the game folders, mapped to the game each palette
 * was made for. Other old palettes are gone: they read as "Match my game".
 */
const LEGACY_THEME_GAMES: Readonly<Record<string, string>> = {
    khakii: 'black-myth-wukong',
    mako: 'ff7rebirth',
    ff7: 'ff7remake',
    hogleg: 'hogwarts-legacy',
    '5': 'lockdown-protocol',
    delta: 'mgs-delta',
    '4': 'orcs-must-die-3',
    pals: 'palworld',
    stellar: 'stellar-blade',
    ikon: 'tekken8',
    dark: 'the-killing-antidote',
};

/** A stored theme id as one of today's: 'auto', 'modhub' or 'game:<key>'. */
export function normalizeThemeId(id: string | null | undefined): string {
    if (!id) return AUTO_THEME_ID;
    if (id === AUTO_THEME_ID || BY_ID.has(id) || GAME_THEME_ID.test(id)) return id;
    const legacy = LEGACY_THEME_GAMES[id];
    return legacy ? gameThemeId(legacy) : AUTO_THEME_ID;
}

/** The game parts a game theme needs. */
export type GameThemeSource = Pick<GameDefinition, 'key' | 'name' | 'themeVars'>;

const derivedCache = new Map<string, ThemeDefinition>();

/** A theme built from a game's own theme file (cached per game + colours). */
function themeFromGame(game: GameThemeSource, vars: Readonly<Record<string, string>>): ThemeDefinition | null {
    const src = normalizeThemeVars(vars);
    if (Object.keys(src).length === 0) return null;
    const cacheKey = `${game.key}|${JSON.stringify(src)}`;
    const hit = derivedCache.get(cacheKey);
    if (hit) return hit;
    const { scheme, tokens } = deriveTokens(gameThemeId(game.key), src);
    const complete = Object.fromEntries(THEME_TOKENS.map((token) => [token, tokens[token] ?? defaultTheme().tokens[token]])) as Record<ThemeToken, string>;
    const theme: ThemeDefinition = { id: gameThemeId(game.key), name: game.name, featured: false, scheme, aliasOf: null, source: 'game', tokens: complete };
    derivedCache.set(cacheKey, theme);
    return theme;
}

/** A game's theme (its theme.css), or null when it has none. */
export function ownGameTheme(game: GameThemeSource | null | undefined): ThemeDefinition | null {
    return game?.themeVars ? themeFromGame(game, game.themeVars) : null;
}

/** "Match my game": the active game's theme.css, else the app's own theme. */
export function gameTheme(game: GameThemeSource | null | undefined): ThemeDefinition {
    return ownGameTheme(game) ?? defaultTheme();
}

/** The game themes the picker offers: every installed game config with a theme.css, by name. */
export function gameThemes(catalog: readonly GameThemeSource[] | null | undefined): { id: string; game: GameThemeSource; theme: ThemeDefinition }[] {
    return (catalog ?? [])
        .map((game) => ({ id: gameThemeId(game.key), game, theme: ownGameTheme(game) }))
        .filter((entry): entry is { id: string; game: GameThemeSource; theme: ThemeDefinition } => entry.theme !== null)
        .sort((a, b) => a.game.name.localeCompare(b.game.name));
}

/**
 * Resolves a stored theme id to a concrete theme. `game` is the active game ('auto'); `catalog`
 * supplies the other games' theme files ('game:<key>'). A game theme whose config is missing or has
 * no theme.css falls back to the app's theme.
 */
export function resolveTheme(id: string | null | undefined, game?: GameThemeSource | null, catalog?: readonly GameThemeSource[] | null): ThemeDefinition {
    const normalized = normalizeThemeId(id);
    if (normalized === AUTO_THEME_ID) return gameTheme(game);
    const key = GAME_THEME_ID.exec(normalized)?.[1];
    if (key) {
        const source = catalog?.find((def) => def.key === key) ?? (game?.key === key ? game : null);
        return ownGameTheme(source) ?? defaultTheme();
    }
    return getThemeById(normalized) ?? defaultTheme();
}

/** CSS custom properties for a theme, usable as an inline `style` to scope a preview. Cached. */
const styleCache = new WeakMap<ThemeDefinition, Record<string, string>>();
export function themeStyle(theme: ThemeDefinition): Record<string, string> {
    const hit = styleCache.get(theme);
    if (hit) return hit;
    const style: Record<string, string> = {};
    for (const token of THEME_TOKENS) style[`--c-${token}`] = theme.tokens[token];
    // Older names must resolve inside the scope too (on :root styles.css does this).
    for (const [alias, token] of Object.entries(LEGACY_TOKEN_ALIASES)) style[`--c-${alias}`] = `var(--c-${token})`;
    styleCache.set(theme, style);
    return style;
}

const LAST_THEME_KEY = 'umh.lastTheme';
let applied: ThemeDefinition | null = null;

/**
 * Writes a theme's tokens on :root (no React involved, so it is instant). Skips work when the
 * same theme is already applied. Remembers it locally so the next start paints in the right
 * colours, game-file themes included.
 */
export function applyTheme(theme: ThemeDefinition): ThemeDefinition {
    if (applied === theme) return theme;
    const root = document.documentElement;
    for (const token of THEME_TOKENS) {
        if (applied?.tokens[token] !== theme.tokens[token]) root.style.setProperty(`--c-${token}`, theme.tokens[token]);
    }
    root.style.colorScheme = theme.scheme;
    root.dataset.theme = theme.id;
    root.dataset.scheme = theme.scheme;
    applied = theme;
    try {
        localStorage.setItem(LAST_THEME_KEY, JSON.stringify({ id: theme.id, scheme: theme.scheme, tokens: theme.tokens }));
    } catch {
        /* storage unavailable: not important */
    }
    return theme;
}

/** The theme applied on the previous run (built-in or a game's own), for the first paint. */
export function lastAppliedTheme(): ThemeDefinition {
    try {
        const raw = localStorage.getItem(LAST_THEME_KEY);
        if (!raw) return defaultTheme();
        if (!raw.startsWith('{')) return getThemeById(raw) ?? defaultTheme();
        const parsed = JSON.parse(raw) as { id?: unknown; scheme?: unknown; tokens?: unknown };
        const builtIn = typeof parsed.id === 'string' ? getThemeById(parsed.id) : null;
        if (builtIn) return builtIn;
        const tokens = parsed.tokens as Record<string, unknown> | undefined;
        if (!tokens || typeof tokens !== 'object') return defaultTheme();
        const base = defaultTheme();
        const complete = Object.fromEntries(
            THEME_TOKENS.map((token) => {
                const value = tokens[token];
                return [token, typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : base.tokens[token]];
            }),
        ) as Record<ThemeToken, string>;
        return { ...base, id: typeof parsed.id === 'string' ? parsed.id : 'game', scheme: parsed.scheme === 'light' ? 'light' : 'dark', source: 'game', tokens: complete };
    } catch {
        return defaultTheme();
    }
}

// ───────────────────────────── backgrounds ─────────────────────────────

/**
 * Background ids (settings.appearance.background):
 *  - `active:<n>`      backdrop n of whichever game is active (follows game switches)
 *  - `<gameKey>:<n>`   a fixed backdrop of one game
 * Images come from each game's definition (`art.backgrounds`), never from bundled paths.
 */
const BACKGROUND_ID = /^([a-z0-9][a-z0-9-]{0,39}):([1-9])$/;

export function parseBackgroundId(id: string | null | undefined): { owner: string; index: number } | null {
    const match = id ? BACKGROUND_ID.exec(id) : null;
    return match?.[1] && match[2] ? { owner: match[1], index: Number(match[2]) } : null;
}

/** URL of the image a background id points at, or null when none applies. */
export function backgroundUrl(id: string | null | undefined, catalog: readonly Pick<GameDefinition, 'key' | 'art'>[] | undefined, activeGameKey: string | null | undefined): string | null {
    const parsed = parseBackgroundId(id);
    if (!parsed) return null;
    const key = parsed.owner === 'active' ? activeGameKey : parsed.owner;
    if (!key) return null;
    const def = catalog?.find((g) => g.key === key);
    return def?.art.backgrounds[parsed.index - 1] ?? null;
}
