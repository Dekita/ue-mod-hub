/**
 * Applies the font settings (settings.appearance.textFont / headingFont / textSize) by writing CSS
 * variables on :root, like themes: no React, so picking a font is instant. styles.css consumes
 * --font-text (everything), --font-heading (brand moments: .umh-brand), --root-size and the
 * --fw-* weight scale (lighter for the Lexend family).
 */
import { DEFAULT_HEADING_FONT, DEFAULT_TEXT_FONT, TEXT_SIZES, TEXT_SIZE_PX, fontStack, fontWeights, isFontChoice } from '@shared/fonts';
import type { TextSize } from '@shared/fonts';

export interface FontSettings {
    textFont: string;
    headingFont: string;
    textSize: TextSize;
}

export const DEFAULT_FONTS: FontSettings = { textFont: DEFAULT_TEXT_FONT, headingFont: DEFAULT_HEADING_FONT, textSize: 'md' };

const LAST_FONTS_KEY = 'umh.lastFonts';
let applied: string | null = null;

/** Writes the stacks and root size on :root; remembers them so the next start paints with them. */
export function applyFonts(fonts: FontSettings): void {
    const key = `${fonts.textFont}|${fonts.headingFont}|${fonts.textSize}`;
    if (applied === key) return;
    const root = document.documentElement;
    root.style.setProperty('--font-text', fontStack(fonts.textFont, 'text'));
    root.style.setProperty('--font-heading', fontStack(fonts.headingFont, 'heading'));
    root.style.setProperty('--root-size', `${TEXT_SIZE_PX[fonts.textSize] ?? TEXT_SIZE_PX.md}px`);
    const weights = fontWeights(fonts.textFont);
    root.style.setProperty('--fw-bold', String(weights.bold));
    root.style.setProperty('--fw-extrabold', String(weights.extrabold));
    root.style.setProperty('--fw-black', String(weights.black));
    applied = key;
    try {
        localStorage.setItem(LAST_FONTS_KEY, JSON.stringify(fonts));
    } catch {
        /* storage unavailable: not important */
    }
}

/** The fonts applied on the previous run, validated (for the first paint, before settings load). */
export function lastAppliedFonts(): FontSettings {
    try {
        const parsed = JSON.parse(localStorage.getItem(LAST_FONTS_KEY) ?? 'null') as Partial<Record<keyof FontSettings, unknown>> | null;
        if (!parsed || typeof parsed !== 'object') return DEFAULT_FONTS;
        return {
            textFont: isFontChoice(parsed.textFont, 'text') ? parsed.textFont : DEFAULT_FONTS.textFont,
            headingFont: isFontChoice(parsed.headingFont, 'heading') ? parsed.headingFont : DEFAULT_FONTS.headingFont,
            textSize: (TEXT_SIZES as readonly unknown[]).includes(parsed.textSize) ? (parsed.textSize as TextSize) : DEFAULT_FONTS.textSize,
        };
    } catch {
        return DEFAULT_FONTS;
    }
}

let canvas: CanvasRenderingContext2D | null | undefined;
const PROBE = 'mmmmmmmmmmlli1WQ@#';

/**
 * Whether an installed font family resolves on this PC. `document.fonts.check()` answers true for
 * any family it has no @font-face for, so this measures instead: a family that changes the width
 * of a probe string against two different generic fallbacks is really there.
 * `family` must already be a valid family name (see isValidCustomFontName).
 */
export function isFontInstalled(family: string): boolean {
    if (canvas === undefined) canvas = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
    if (!canvas) return false;
    const ctx = canvas;
    const width = (font: string) => {
        ctx.font = `72px ${font}`;
        return ctx.measureText(PROBE).width;
    };
    return ['monospace', 'serif'].some((generic) => width(`'${family}', ${generic}`) !== width(generic));
}
