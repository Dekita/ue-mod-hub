/**
 * App fonts (settings.appearance.textFont / headingFont / textSize). Shared by the main process
 * (validation) and the renderer (CSS stacks). Electron-free, DOM-free.
 *
 * A font choice is a short string:
 *   'lexend' | 'lexend-zetta'        the bundled brand fonts (public/fonts/lexend)
 *   'system'                         the OS UI font
 *   'segoe-ui' | 'arial' | …         common installed families (FONT_PRESETS)
 *   'same'                           heading only: follow the text font
 *   'custom:<name>'                  any installed family the user typed (see isValidCustomFontName)
 * The value ends up inside a CSS font-family list, so custom names are checked strictly and
 * always emitted quoted; anything else is rejected.
 */

export type FontRole = 'text' | 'heading';

export const TEXT_SIZES = ['sm', 'md', 'lg'] as const;
export type TextSize = (typeof TEXT_SIZES)[number];
/** Root font size per text size; every rem-based size in the UI scales with it. */
export const TEXT_SIZE_PX: Record<TextSize, number> = { sm: 15, md: 16, lg: 17 };

export const DEFAULT_TEXT_FONT = 'lexend';
export const DEFAULT_HEADING_FONT = 'lexend-zetta';

/** The bundled fonts, quoted for CSS. Always the last named fonts in every stack. */
const LEXEND = "'Lexend'";
const LEXEND_ZETTA = "'Lexend Zetta'";
const GENERIC = "'Segoe UI', system-ui, sans-serif";

export interface FontPreset {
    id: string;
    /** Display name (a font's own name; not translated). Empty for 'system', which is labelled by the UI. */
    label: string;
    /** Family names to put first in the stack (unquoted; quoted when emitted). Empty for presets with a raw stack. */
    families: readonly string[];
    /** Bundled with the app (always available). */
    bundled?: boolean;
    /** Generic family after the bundled fallback ('serif' for Georgia, 'monospace' for Consolas). */
    generic?: string;
    /** Only offered for this role (Lexend Zetta ships one 800 weight: headings only). */
    only?: FontRole;
    /** The Lexend family runs heavy: its weight names are one step lighter (see FONT_WEIGHTS). */
    heavy?: boolean;
}

export const FONT_PRESETS: readonly FontPreset[] = [
    { id: 'lexend', label: 'Lexend', families: ['Lexend'], bundled: true, heavy: true },
    { id: 'lexend-zetta', label: 'Lexend Zetta', families: ['Lexend Zetta'], bundled: true, only: 'heading' },
    // Also bundled (public/fonts/<id>, Fontsource builds of Google Fonts, SIL OFL), so every PC has them.
    { id: 'source-sans-3', label: 'Source Sans 3', families: ['Source Sans 3'], bundled: true },
    { id: 'lexend-deca', label: 'Lexend Deca', families: ['Lexend Deca'], bundled: true, heavy: true },
    { id: 'atkinson-hyperlegible', label: 'Atkinson Hyperlegible', families: ['Atkinson Hyperlegible Next'], bundled: true },
    { id: 'nunito', label: 'Nunito', families: ['Nunito'], bundled: true },
    { id: 'system', label: '', families: [] },
    { id: 'segoe-ui', label: 'Segoe UI', families: ['Segoe UI'] },
    { id: 'arial', label: 'Arial', families: ['Arial'] },
    { id: 'verdana', label: 'Verdana', families: ['Verdana'] },
    { id: 'tahoma', label: 'Tahoma', families: ['Tahoma'] },
    { id: 'trebuchet', label: 'Trebuchet MS', families: ['Trebuchet MS'] },
    { id: 'georgia', label: 'Georgia', families: ['Georgia'], generic: 'serif' },
    { id: 'consolas', label: 'Consolas', families: ['Consolas'], generic: 'monospace' },
];

const PRESETS = new Map(FONT_PRESETS.map((p) => [p.id, p]));

export const MAX_CUSTOM_FONT_LENGTH = 60;
const CUSTOM_PREFIX = 'custom:';

/**
 * A family name the user typed: letters (any script), digits, spaces, '-' and '_', 1–60 chars,
 * no leading/trailing or double spaces. That rules out quotes, commas, semicolons, braces,
 * backslashes, parentheses (so no `url(`), and anything else that could escape a quoted CSS string.
 */
export function isValidCustomFontName(name: string): boolean {
    return name.length > 0 && name.length <= MAX_CUSTOM_FONT_LENGTH && /^[\p{L}\p{N}_-]+(?: [\p{L}\p{N}_-]+)*$/u.test(name);
}

/** Cleans what was typed (trim, collapse spaces); returns null when it still isn't a valid name. */
export function normalizeCustomFontName(input: string): string | null {
    const name = input.trim().replace(/\s+/g, ' ');
    return isValidCustomFontName(name) ? name : null;
}

export const customFontChoice = (name: string): string => `${CUSTOM_PREFIX}${name}`;

export type ParsedFont = { kind: 'preset'; preset: FontPreset } | { kind: 'custom'; name: string } | { kind: 'same' };

/** The presets a picker offers for a role. */
export const fontPresetsFor = (role: FontRole): readonly FontPreset[] => FONT_PRESETS.filter((p) => !p.only || p.only === role);

/** Reads a stored choice; null when it isn't valid for the role. */
export function parseFontChoice(value: unknown, role: FontRole): ParsedFont | null {
    if (typeof value !== 'string') return null;
    if (value === 'same') return role === 'heading' ? { kind: 'same' } : null;
    if (value.startsWith(CUSTOM_PREFIX)) {
        const name = value.slice(CUSTOM_PREFIX.length);
        return isValidCustomFontName(name) ? { kind: 'custom', name } : null;
    }
    const preset = PRESETS.get(value);
    return preset && (!preset.only || preset.only === role) ? { kind: 'preset', preset } : null;
}

export const isFontChoice = (value: unknown, role: FontRole): value is string => parseFontChoice(value, role) !== null;

export interface FontWeights {
    bold: number;
    extrabold: number;
    black: number;
}

/** Lexend-family text fonts use a lighter scale; everything else the usual one. */
export const FONT_WEIGHTS = { heavy: { bold: 600, extrabold: 700, black: 800 }, normal: { bold: 700, extrabold: 800, black: 900 } } as const satisfies Record<string, FontWeights>;

/** The weight scale for a text font choice (the default for invalid values). */
export function fontWeights(value: unknown): FontWeights {
    const parsed = parseFontChoice(value, 'text') ?? parseFontChoice(DEFAULT_TEXT_FONT, 'text');
    return parsed?.kind === 'preset' && parsed.preset.heavy ? FONT_WEIGHTS.heavy : FONT_WEIGHTS.normal;
}

/** Quotes a validated family name for CSS. */
const quote = (family: string) => `'${family}'`;

/** The bundled font that stands in when the chosen one is missing. */
const fallbackFor = (role: FontRole) => (role === 'heading' ? `${LEXEND_ZETTA}, ${LEXEND}` : LEXEND);

/**
 * The CSS font-family value for a choice. Invalid choices give the role's default. The bundled
 * font always follows the chosen family, so a missing font falls back to it, never to a browser default.
 *
 *   fontStack('verdana', 'text')        → "'Verdana', 'Lexend', 'Segoe UI', system-ui, sans-serif"
 *   fontStack('custom:Comic Neue', 'text') → "'Comic Neue', 'Lexend', 'Segoe UI', system-ui, sans-serif"
 *   fontStack('same', 'heading')        → "var(--font-text)"
 */
export function fontStack(value: unknown, role: FontRole): string {
    const parsed = parseFontChoice(value, role) ?? parseFontChoice(role === 'heading' ? DEFAULT_HEADING_FONT : DEFAULT_TEXT_FONT, role);
    if (!parsed) return `${LEXEND}, ${GENERIC}`;
    if (parsed.kind === 'same') return 'var(--font-text)';
    const fallback = fallbackFor(role);
    if (parsed.kind === 'custom') return `${quote(parsed.name)}, ${fallback}, ${GENERIC}`;
    const { preset } = parsed;
    if (preset.id === 'system') return `system-ui, 'Segoe UI', ${fallback}, sans-serif`;
    if (preset.id === 'lexend') return `${LEXEND}, ${GENERIC}`;
    if (preset.id === 'lexend-zetta') return `${LEXEND_ZETTA}, ${LEXEND}, ${GENERIC}`;
    const generic = preset.generic ? `, ${preset.generic}` : '';
    return `${preset.families.map(quote).join(', ')}, ${fallback}${generic}, ${GENERIC}`;
}
