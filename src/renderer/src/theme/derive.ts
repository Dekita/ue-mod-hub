/**
 * Maps a classic `--dek-*` theme (the original app's theme files, and the theme files games ship
 * with) onto the app's colour tokens. Shared by scripts/generate-themes.mjs (the built-in themes)
 * and the runtime ("Match my game" with a game's own theme file), so both look the same.
 *
 * Each legacy colour is mapped onto the token it played in the original app:
 *
 *   body      ← body-color            (window background behind the art)
 *   text      ← text-color            (body copy)
 *   muted     ← modal-text-color      (secondary copy; derived from text when it is not dimmer)
 *   panel     ← modal-body-color      (modals and big panels)
 *   card      ← card-body-color       (cards and default block buttons)
 *   edge      ← modal-border-color    (the chunky 3px borders)
 *   bar       ← info-normal           (the title bar strip / appbar)
 *   pri       ← primary-normal        (btn-primary), pri-hi ← primary-light
 *   acc       ← success-normal        (the original launch button was btn-success),
 *   acc-lo    ← success-darker        (its border / the ledge)
 *   acc-text  ← warning-normal        (the active nav link was text-warning)
 *   name      ← primary-light         (mod and server names)
 *
 * Derived (no legacy equivalent): edge2, inset, nav, heading, and on-* colours for text on fills.
 *
 * Contrast safety net, for TEXT only: `text` and `heading` ≥ 7:1, every other text colour ≥ 4.5:1
 * against the surfaces it sits on. Colours are nudged in lightness (hue kept), never replaced.
 * Surfaces are left alone, except where even pure white/black text could not reach 7:1 on them;
 * those move in lightness only (reported through `report`).
 *
 * Erasable TypeScript only (Node runs this file directly for the generator script).
 */

export type Scheme = 'dark' | 'light';
export type DerivedTokens = Record<string, string>;

export interface DeriveReport {
    nudges: { themeId: string; token: string; from: string; to: string; reached: boolean; ratio: number }[];
    replaced: { themeId: string; token: string; from: string; to: string }[];
}

type Rgb = [number, number, number];
interface Oklch {
    l: number;
    c: number;
    h: number;
}

// ───────────────────────────── parsing ─────────────────────────────

const NAMED: Record<string, string> = { white: '#ffffff', black: '#000000' };

const expand = (hex: string): string => (hex.length === 4 ? `#${[...hex.slice(1)].map((c) => c + c).join('')}` : hex);

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

function channel(text: string, scale: number): number | null {
    const t = text.trim();
    const n = Number.parseFloat(t);
    if (!Number.isFinite(n)) return null;
    return t.endsWith('%') ? clamp(n / 100, 0, 1) : clamp(n / scale, 0, 1);
}

function hslToRgb(h: number, s: number, l: number): Rgb {
    const k = (n: number) => (n + h / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    return [f(0), f(8), f(4)];
}

/**
 * Parses a plain CSS colour (#rgb, #rgba, #rrggbb, #rrggbbaa, rgb()/rgba(), hsl()/hsla(), white,
 * black) to #rrggbb. Alpha is dropped. Anything else → null.
 */
export function parseColor(value: string): string | null {
    const v = value.trim().toLowerCase();
    if (NAMED[v]) return NAMED[v];
    if (/^#[0-9a-f]{3,4}$/.test(v)) return expand(v.slice(0, 4));
    if (/^#[0-9a-f]{6}([0-9a-f]{2})?$/.test(v)) return v.slice(0, 7);
    const fn = /^(rgba?|hsla?)\(([^)]*)\)$/.exec(v);
    if (!fn) return null;
    const parts = (fn[2] ?? '')
        .replace(/\//g, ' ')
        .split(/[\s,]+/)
        .filter(Boolean);
    if (parts.length < 3) return null;
    const [a, b, c] = parts as [string, string, string];
    if (fn[1]?.startsWith('rgb')) {
        const rgb = [channel(a, 255), channel(b, 255), channel(c, 255)];
        if (rgb.some((x) => x === null)) return null;
        return rgbToHex(rgb as Rgb);
    }
    const h = Number.parseFloat(a);
    const s = channel(b, 100);
    const l = channel(c, 100);
    if (!Number.isFinite(h) || s === null || l === null) return null;
    return rgbToHex(hslToRgb(((h % 360) + 360) % 360, s, l));
}

/** Reads `--dek-*` colours from a classic theme file (`var(--dek-…)` references resolved). */
export function parseThemeFile(text: string): Record<string, string> {
    const vars: Record<string, string> = {};
    const clean = text.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const block of clean.match(/:root\s*\{[^}]*\}/g) ?? []) {
        for (const m of block.matchAll(/--dek-([\w-]+)\s*:\s*([^;]+);/g)) if (m[1] && m[2]) vars[m[1]] = m[2].trim();
    }
    const resolveVar = (value: string, depth = 0): string | null => {
        if (depth > 10) return null;
        const ref = /^var\(--dek-([\w-]+)\)$/.exec(value);
        if (ref) {
            const target = ref[1] ? vars[ref[1]] : undefined;
            return target ? resolveVar(target, depth + 1) : null;
        }
        return parseColor(value);
    };
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(vars)) {
        const v = resolveVar(value);
        if (v) out[key] = v;
    }
    return out;
}

/**
 * Normalises a game's theme colours (keys `--dek-body-color` or `body-color`, plain CSS colours)
 * to the `body-color → #rrggbb` shape deriveTokens takes. Unparseable entries are dropped.
 */
export function normalizeThemeVars(vars: Readonly<Record<string, string>>): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(vars)) {
        const name = key.trim().toLowerCase().replace(/^--dek-/, '');
        if (!/^[a-z0-9-]+$/.test(name) || typeof value !== 'string') continue;
        const hex = parseColor(value);
        if (hex) out[name] = hex;
    }
    return out;
}

// ─────────────────────────── colour maths ──────────────────────────

function hexToRgb(hex: string): Rgb {
    const h = expand(hex).slice(1);
    return [0, 2, 4].map((i) => Number.parseInt(h.slice(i, i + 2), 16) / 255) as Rgb;
}
const toLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const fromLinear = (c: number): number => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

function rgbToOklch([r, g, b]: Rgb): Oklch {
    const lr = toLinear(r);
    const lg = toLinear(g);
    const lb = toLinear(b);
    const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
    const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
    const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
    const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
    const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
    const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
    let H = (Math.atan2(B, A) * 180) / Math.PI;
    if (H < 0) H += 360;
    return { l: L, c: Math.hypot(A, B), h: H };
}

function oklchToLinear({ l: L, c: C, h: H }: Oklch): Rgb {
    const a = C * Math.cos((H * Math.PI) / 180);
    const b = C * Math.sin((H * Math.PI) / 180);
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    return [
        4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
        -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
        -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ];
}

const inGamut = (lin: Rgb): boolean => lin.every((v) => v >= -0.0005 && v <= 1.0005);

/** Converts to sRGB, reducing chroma until the colour fits the gamut. */
function oklchToRgb(color: Oklch): Rgb {
    let lo = 0;
    let hi = color.c;
    let c: Oklch = { ...color, l: clamp(color.l, 0, 1) };
    if (!inGamut(oklchToLinear(c))) {
        for (let i = 0; i < 24; i++) {
            const mid = (lo + hi) / 2;
            if (inGamut(oklchToLinear({ ...c, c: mid }))) lo = mid;
            else hi = mid;
        }
        c = { ...c, c: lo };
    }
    return oklchToLinear(c).map((v) => clamp(fromLinear(clamp(v, 0, 1)), 0, 1)) as Rgb;
}

const rgbToHex = (rgb: Rgb): string =>
    `#${rgb
        .map((v) =>
            Math.round(v * 255)
                .toString(16)
                .padStart(2, '0'),
        )
        .join('')}`;
const hexToOklch = (hex: string): Oklch => rgbToOklch(hexToRgb(hex));
const oklchToHex = (c: Oklch): string => rgbToHex(oklchToRgb(c));

export function luminance(hex: string): number {
    const [r, g, b] = hexToRgb(hex).map(toLinear) as Rgb;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a: string, b: string): number {
    const la = luminance(a);
    const lb = luminance(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
const minContrast = (hex: string, bgs: readonly string[]): number => Math.min(...bgs.map((bg) => contrast(hex, bg)));

const shift = (hex: string, dl: number, chromaScale = 1): string => {
    const c = hexToOklch(hex);
    return oklchToHex({ ...c, l: clamp(c.l + dl, 0, 1), c: c.c * chromaScale });
};
/** Mix via sRGB (good enough for surface blends). */
function mix(a: string, b: string, t: number): string {
    const x = hexToRgb(a);
    const y = hexToRgb(b);
    return rgbToHex(x.map((v, i) => v + ((y[i] ?? v) - v) * t) as Rgb);
}

/** Searches lightness in one direction for the smallest change reaching `target`; null if impossible. */
function searchLightness(hex: string, bgs: readonly string[], target: number, direction: number): string | null {
    const base = hexToOklch(hex);
    const end = direction > 0 ? 1 : 0;
    if (minContrast(oklchToHex({ ...base, l: end }), bgs) < target) return null;
    let lo = base.l;
    let hi = end;
    let best = oklchToHex({ ...base, l: end });
    for (let i = 0; i < 30; i++) {
        const mid = (lo + hi) / 2;
        const candidate = oklchToHex({ ...base, l: mid });
        if (minContrast(candidate, bgs) >= target) {
            best = candidate;
            hi = mid;
        } else lo = mid;
    }
    return best;
}

// ───────────────────────────── derivation ──────────────────────────

/** Hue ranges (OKLCH degrees) that read as the semantic meaning. */
const SEMANTIC_HUES: Record<string, [number, number][]> = {
    success: [[115, 185]],
    warning: [[45, 110]],
    danger: [
        [0, 40],
        [340, 360],
    ],
};
const FALLBACK: Record<string, string> = { success: '#3f9a52', warning: '#d0952b', danger: '#d1434f', info: '#4a8fd6' };

/** State colours keep the legacy colour only when its hue actually reads as that state. */
function semanticOrFallback(role: string, hex: string | undefined): string {
    const fallback = FALLBACK[role] ?? '#888888';
    if (!hex) return fallback;
    const ranges = SEMANTIC_HUES[role];
    if (!ranges) return hex;
    const { c, h } = hexToOklch(hex);
    if (c < 0.05) return fallback;
    return ranges.some(([a, b]) => h >= a && h <= b) ? hex : fallback;
}

/**
 * Derives every app colour token from a classic theme's colours (`body-color → #rrggbb`, as from
 * parseThemeFile / normalizeThemeVars). Missing colours fall back to sensible derivations.
 */
export function deriveTokens(id: string, src: Readonly<Record<string, string>>, report?: DeriveReport): { scheme: Scheme; tokens: DerivedTokens } {
    const ensureText = (token: string, hex: string, bgs: readonly string[], target: number, direction: number): string => {
        if (minContrast(hex, bgs) >= target) return hex;
        const out =
            searchLightness(hex, bgs, target, direction) ??
            searchLightness(hex, bgs, target, -direction) ??
            [shift(hex, 1), shift(hex, -1)].sort((a, b) => minContrast(b, bgs) - minContrast(a, bgs))[0] ??
            hex;
        report?.nudges.push({ themeId: id, token, from: hex, to: out, reached: minContrast(out, bgs) >= target, ratio: minContrast(out, bgs) });
        return out;
    };

    const text0 = src['text-color'] ?? '#f3f4f3';
    const panel0 = src['modal-body-color'] ?? src['body-color'] ?? '#1a1424';
    // Dark scheme when light text reads better on the panel than dark text would.
    const scheme: Scheme = contrast('#ffffff', panel0) >= contrast('#000000', panel0) ? 'dark' : 'light';
    const dir = scheme === 'dark' ? 1 : -1;
    const extreme = scheme === 'dark' ? '#ffffff' : '#000000';

    const fixSurface = (token: string, hex: string): string => {
        if (contrast(extreme, hex) >= 7.5) return hex;
        const out = searchLightness(hex, [extreme], 8, -dir) ?? (scheme === 'dark' ? '#000000' : '#ffffff');
        report?.replaced.push({ themeId: id, token, from: hex, to: out });
        return out;
    };
    const panel = fixSurface('panel', panel0);
    const body = fixSurface('body', src['body-color'] ?? panel);
    const card = fixSurface('card', src['card-body-color'] ?? panel);
    const edge = src['modal-border-color'] ?? shift(panel, dir * 0.06);
    const edge2 = scheme === 'dark' ? mix(body, panel, 0.25) : shift(edge, -0.08);
    const inset = scheme === 'dark' ? mix(body, panel, 0.25) : mix(panel, '#ffffff', 0.55);
    const nav = scheme === 'dark' ? mix(body, '#000000', 0.3) : mix(body, '#000000', 0.04);
    const bar = src['info-normal'] ?? shift(panel, dir * 0.12);
    const pri = src['primary-normal'] ?? '#3b72c2';
    const priHi = src['primary-light'] ?? shift(pri, 0.15);
    const acc = src['success-normal'] ?? pri;
    // Top of the accent block's sheen: lighter and slightly richer, never so light that the white
    // label stops reading where it already did.
    const whiteOnAcc = Math.min(4.5, contrast('#ffffff', acc));
    let accHi = acc;
    for (let lift = 0.08; lift > 0; lift -= 0.01) {
        const candidate = shift(acc, lift, 1.15);
        if (contrast('#ffffff', candidate) >= whiteOnAcc) {
            accHi = candidate;
            break;
        }
    }
    const accLo = src['success-darker'] ?? shift(acc, -0.1);

    const text = ensureText('text', text0, [panel, card, inset, body], 7, dir);
    const heading = ensureText('heading', scheme === 'dark' ? '#ffffff' : shift(text, -0.1), [panel, card, body], 7, dir);

    // modal-text-color is the dimmer copy colour; when a theme set it brighter than (or equal to)
    // the body text, derive a dimmer one from the text instead.
    const modalText = src['modal-text-color'];
    const dimmer = modalText && (scheme === 'dark' ? luminance(modalText) < luminance(text) * 0.85 : luminance(modalText) > luminance(text) * 1.3);
    const mutedSeed = dimmer && modalText ? modalText : mix(text, panel, 0.3);
    const muted = ensureText('muted', mutedSeed, [panel, card, inset, body, nav], 4.5, dir);
    const accText = ensureText('acc-text', src['warning-normal'] ?? accHi, [panel, card, inset, body, nav], 4.5, dir);
    const name = ensureText('name', priHi, [card, panel], 4.5, dir);

    /** White if it reads on every given fill, else the theme's dark text nudged until it does. */
    const onFill = (token: string, fills: readonly string[]): string => {
        if (minContrast('#ffffff', fills) >= 4.5) return '#ffffff';
        const dark = scheme === 'dark' ? body : heading;
        return searchLightness(dark, fills, 4.5, -1) ?? ensureText(token, '#ffffff', fills, 4.5, 1);
    };

    const tokens: DerivedTokens = {
        body,
        text,
        heading,
        muted,
        panel,
        card,
        edge,
        edge2,
        inset,
        nav,
        bar,
        'on-bar': onFill('on-bar', [bar]),
        pri,
        'pri-hi': priHi,
        'on-pri': onFill('on-pri', [pri]),
        acc,
        'acc-hi': accHi,
        'acc-lo': accLo,
        'on-acc': onFill('on-acc', [acc, accHi]),
        'acc-text': accText,
        name,
    };

    for (const role of ['success', 'warning', 'danger', 'info']) {
        const legacy = src[`${role}-normal`];
        const fill = semanticOrFallback(role, legacy);
        const inkSeed = fill === legacy ? (scheme === 'dark' ? (src[`${role}-light`] ?? fill) : (src[`${role}-darker`] ?? fill)) : fill;
        tokens[role] = fill;
        tokens[`on-${role}`] = onFill(`on-${role}`, [fill]);
        tokens[`${role}-ink`] = ensureText(`${role}-ink`, inkSeed, [panel, card, inset], 4.5, dir);
    }
    return { scheme, tokens };
}
