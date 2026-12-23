/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/shared/fonts.ts
* 
* Defines the bundled app fonts and parses font choices, shared by main validation and renderer CSS
* stacks.
* 
* App fonts (settings.appearance.textFont / headingFont / textSize). Shared by the main process
* (validation) and the renderer (CSS stacks). Electron-free, DOM-free.
* 
* Only fonts that ship with the app are offered (public/fonts/<id>, SIL OFL), so every PC renders
* the same thing. A font choice is a preset id ('lexend', 'nunito', …); the heading font may also
* be 'same' (follow the text font, the default).
* 
*/

export type FontRole = 'text' | 'heading';

export const TEXT_SIZES = ['sm', 'md', 'lg'] as const;
export type TextSize = (typeof TEXT_SIZES)[number];
/** Root font size per text size; every rem-based size in the UI scales with it. */
export const TEXT_SIZE_PX: Record<TextSize, number> = { sm: 15, md: 16, lg: 17 };

export const DEFAULT_TEXT_FONT = 'lexend';
export const DEFAULT_HEADING_FONT = 'same';

export interface FontPreset {
    id: string;
    /** The font's own name (not translated). */
    label: string;
    /** CSS family name, as declared by the @font-face rules in fonts.css (generated: yarn gen:fonts). */
    family: string;
    /** The Lexend family runs heavy: its weight names are one step lighter (see FONT_WEIGHTS). */
    heavy?: boolean;
    /** Folder under public/fonts holding its .woff2 files, when it is not the id. */
    dir?: string;
}

/** The bundled fonts (Fontsource builds of Google Fonts), in picker order. */
export const FONT_PRESETS: readonly FontPreset[] = [
    { id: 'lexend', label: 'Lexend', family: 'Lexend', heavy: true },
    { id: 'source-sans-3', label: 'Source Sans 3', family: 'Source Sans 3' },
    { id: 'lexend-deca', label: 'Lexend Deca', family: 'Lexend Deca', heavy: true },
    { id: 'atkinson-hyperlegible', label: 'Atkinson Hyperlegible', family: 'Atkinson Hyperlegible Next', dir: 'atkinson-hyperlegible-next' },
    { id: 'nunito', label: 'Nunito', family: 'Nunito' },
];

const PRESETS = new Map(FONT_PRESETS.map((p) => [p.id, p]));

export type ParsedFont = { kind: 'preset'; preset: FontPreset } | { kind: 'same' };

/** Reads a stored choice; null when it isn't valid for the role (old values such as removed fonts included). */
export function parseFontChoice(value: unknown, role: FontRole): ParsedFont | null {
    if (typeof value !== 'string') return null;
    if (value === 'same') return role === 'heading' ? { kind: 'same' } : null;
    const preset = PRESETS.get(value);
    return preset ? { kind: 'preset', preset } : null;
}

export const isFontChoice = (value: unknown, role: FontRole): value is string => parseFontChoice(value, role) !== null;

export interface FontWeights {
    bold: number;
    extrabold: number;
    black: number;
}

/** Lexend-family text fonts use a lighter scale; the others the usual one. */
export const FONT_WEIGHTS = { heavy: { bold: 600, extrabold: 700, black: 800 }, normal: { bold: 700, extrabold: 800, black: 900 } } as const satisfies Record<string, FontWeights>;

/** The weight scale for a text font choice (the default's for invalid values). */
export function fontWeights(value: unknown): FontWeights {
    const parsed = parseFontChoice(value, 'text') ?? parseFontChoice(DEFAULT_TEXT_FONT, 'text');
    return parsed?.kind === 'preset' && parsed.preset.heavy ? FONT_WEIGHTS.heavy : FONT_WEIGHTS.normal;
}

const FALLBACK = "'Lexend', 'Segoe UI', system-ui, sans-serif";

/**
 * The CSS font-family value for a choice. Invalid choices give the role's default. Lexend follows
 * every other family, so a glyph a font lacks still renders in the brand font.
 *
 *   fontStack('nunito', 'text')  → "'Nunito', 'Lexend', 'Segoe UI', system-ui, sans-serif"
 *   fontStack('same', 'heading') → "var(--font-text)"
 */
export function fontStack(value: unknown, role: FontRole): string {
    const parsed = parseFontChoice(value, role) ?? parseFontChoice(role === 'heading' ? DEFAULT_HEADING_FONT : DEFAULT_TEXT_FONT, role);
    if (!parsed || (parsed.kind === 'preset' && parsed.preset.id === 'lexend')) return FALLBACK;
    if (parsed.kind === 'same') return 'var(--font-text)';
    return `'${parsed.preset.family}', ${FALLBACK}`;
}
