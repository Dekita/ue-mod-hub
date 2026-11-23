/**
 * Generates src/renderer/src/theme/themes.generated.ts from the original theme files in
 * src/renderer/scripts/theme-sources/*.css.
 *
 * Each legacy `--dek-*` colour is mapped onto the token it played in the original app:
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
 * Derived (no legacy equivalent): edge2 (dark outer line / ledge), inset (field background),
 * nav (navigation/footer strip), heading, and on-* colours for text on filled surfaces.
 *
 * Contrast safety net, for TEXT only: `text` and `heading` ≥ 7:1, every other text colour ≥ 4.5:1
 * against the surfaces it sits on. Colours are nudged in lightness (hue kept), never replaced.
 * Surfaces are left alone, except where even pure white/black text could not reach 7:1 on them (a
 * light card in a dark theme, a mid-tone panel); those move in lightness only and are logged.
 *
 * Usage: node src/renderer/scripts/generate-themes.mjs
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../..');
const sourceDir = join(repo, 'src/renderer/scripts/theme-sources');
const outFile = join(repo, 'src/renderer/src/theme/themes.generated.ts');

/** Display names and gallery grouping. `featured` = was in the legacy picker. */
const META = {
    modhub: { name: 'Mod Hub', featured: true },
    ff7: { name: 'Midgar', featured: true },
    mako: { name: 'Mako', featured: true },
    pals: { name: 'Pal Island', featured: true },
    ikon: { name: 'Ikon', featured: true },
    khakii: { name: 'Khaki', featured: true },
    hogleg: { name: 'Hogsmeade', featured: true },
    stellar: { name: 'Stellar', featured: true },
    delta: { name: 'Snake Eater', featured: true },
    1: { name: 'Lavender', featured: true },
    2: { name: 'Parchment', featured: true },
    3: { name: 'Slate Sage', featured: true },
    4: { name: 'Ember', featured: true },
    5: { name: 'Graphite', featured: true },
    6: { name: 'Neon Orchid', featured: true },
    7: { name: 'Ultraviolet', featured: true },
    8: { name: 'Copper', featured: true },
    9: { name: 'Deep Forest', featured: true },
    vivid1: { name: 'Vivid Night', featured: false },
    vivid2: { name: 'Vivid Dusk', featured: false },
    'dek-dark': { name: 'Dekita Dark', featured: false },
    'dek-light': { name: 'Dekita Light', featured: false },
    steg1: { name: 'Steel Violet', featured: false },
    'burnt-orange': { name: 'Burnt Orange', featured: false },
    nature1: { name: 'Nature I', featured: false },
    nature2: { name: 'Nature II', featured: false },
    nature3: { name: 'Nature III', featured: false },
    nature4: { name: 'Nature IV', featured: false },
    purple1: { name: 'Purple Haze', featured: false },
    purple2: { name: 'Amethyst', featured: false },
    dark: { name: 'Amber Dark', featured: false },
    dark2: { name: 'Honey Dark', featured: false },
    metroid1: { name: 'Metroid I', featured: false },
    metroid2: { name: 'Metroid II', featured: false },
};
// Explicit order (numeric object keys would otherwise sort first).
const ORDER = [
    'modhub', 'ff7', 'mako', 'pals', 'ikon', 'khakii', 'hogleg', 'stellar', 'delta',
    '1', '2', '3', '4', '5', '6', '7', '8', '9',
    'vivid1', 'vivid2', 'dek-dark', 'dek-light', 'steg1', 'burnt-orange',
    'nature1', 'nature2', 'nature3', 'nature4', 'purple1', 'purple2', 'dark', 'dark2', 'metroid1', 'metroid2',
];

// ───────────────────────────── parsing ─────────────────────────────

const NAMED = { white: '#ffffff', black: '#000000' };

function parseThemeFile(text) {
    const vars = {};
    const clean = text.replace(/\/\*[\s\S]*?\*\//g, '');
    const rootBlocks = clean.match(/:root\s*\{[^}]*\}/g) ?? [];
    for (const block of rootBlocks) {
        for (const m of block.matchAll(/--dek-([\w-]+)\s*:\s*([^;]+);/g)) vars[m[1]] = m[2].trim();
    }
    const resolveVar = (value, depth = 0) => {
        if (depth > 10) return null;
        const ref = /^var\(--dek-([\w-]+)\)$/.exec(value);
        if (ref) return vars[ref[1]] ? resolveVar(vars[ref[1]], depth + 1) : null;
        if (NAMED[value.toLowerCase()]) return NAMED[value.toLowerCase()];
        if (/^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(value)) return expand(value.toLowerCase());
        return null;
    };
    const out = {};
    for (const key of Object.keys(vars)) {
        const v = resolveVar(vars[key]);
        if (v) out[key] = v;
    }
    return out;
}

const expand = (hex) => (hex.length === 4 ? `#${[...hex.slice(1)].map((c) => c + c).join('')}` : hex);

// ─────────────────────────── colour maths ──────────────────────────

function hexToRgb(hex) {
    const h = expand(hex).slice(1);
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
}
const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const fromLinear = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

function rgbToOklch([r, g, b]) {
    const [lr, lg, lb] = [r, g, b].map(toLinear);
    const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
    const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
    const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
    const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
    const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
    const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
    const C = Math.hypot(A, B);
    let H = (Math.atan2(B, A) * 180) / Math.PI;
    if (H < 0) H += 360;
    return { l: L, c: C, h: H };
}

function oklchToLinear({ l: L, c: C, h: H }) {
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

const inGamut = (lin) => lin.every((v) => v >= -0.0005 && v <= 1.0005);

/** Converts to sRGB, reducing chroma until the colour fits the gamut. */
function oklchToRgb(color) {
    let lo = 0;
    let hi = color.c;
    let c = { ...color, l: Math.min(1, Math.max(0, color.l)) };
    if (!inGamut(oklchToLinear(c))) {
        for (let i = 0; i < 24; i++) {
            const mid = (lo + hi) / 2;
            if (inGamut(oklchToLinear({ ...c, c: mid }))) lo = mid;
            else hi = mid;
        }
        c = { ...c, c: lo };
    }
    return oklchToLinear(c).map((v) => Math.min(1, Math.max(0, fromLinear(Math.min(1, Math.max(0, v))))));
}

const rgbToHex = (rgb) => `#${rgb.map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('')}`;
const hexToOklch = (hex) => rgbToOklch(hexToRgb(hex));
const oklchToHex = (c) => rgbToHex(oklchToRgb(c));

function luminance(hex) {
    const [r, g, b] = hexToRgb(hex).map(toLinear);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
    const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
}
const minContrast = (hex, bgs) => Math.min(...bgs.map((bg) => contrast(hex, bg)));

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const shift = (hex, dl, chromaScale = 1) => {
    const c = hexToOklch(hex);
    return oklchToHex({ ...c, l: clamp(c.l + dl, 0, 1), c: c.c * chromaScale });
};
/** Mix in OKLab-ish space via sRGB (good enough for surface blends). */
function mix(a, b, t) {
    const [x, y] = [hexToRgb(a), hexToRgb(b)];
    return rgbToHex(x.map((v, i) => v + (y[i] - v) * t));
}

/** Searches lightness in one direction for the smallest change reaching `target`; null if impossible. */
function searchLightness(hex, bgs, target, direction) {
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

const nudges = [];
/**
 * Nudges a text colour's lightness (hue kept) until it reaches `target` against every background.
 * Tries the preferred direction first, then the other one; if neither can reach the target, takes
 * whichever extreme gets closest.
 */
function ensureText(themeId, token, hex, bgs, target, direction) {
    if (minContrast(hex, bgs) >= target) return hex;
    const out =
        searchLightness(hex, bgs, target, direction) ??
        searchLightness(hex, bgs, target, -direction) ??
        [shift(hex, 1), shift(hex, -1)].sort((a, b) => minContrast(b, bgs) - minContrast(a, bgs))[0];
    nudges.push({ themeId, token, from: hex, to: out, reached: minContrast(out, bgs) >= target, ratio: minContrast(out, bgs) });
    return out;
}

// ───────────────────────────── derivation ──────────────────────────

/** Hue ranges (OKLCH degrees) that read as the semantic meaning. */
const SEMANTIC_HUES = {
    success: [[115, 185]],
    warning: [[45, 110]],
    danger: [[0, 40], [340, 360]],
};
const FALLBACK = { success: '#3f9a52', warning: '#d0952b', danger: '#d1434f', info: '#4a8fd6' };

/** State colours keep the legacy colour only when its hue actually reads as that state. */
function semanticOrFallback(role, hex) {
    if (!hex) return FALLBACK[role];
    const ranges = SEMANTIC_HUES[role];
    if (!ranges) return hex;
    const { c, h } = hexToOklch(hex);
    if (c < 0.05) return FALLBACK[role];
    return ranges.some(([a, b]) => h >= a && h <= b) ? hex : FALLBACK[role];
}

const replaced = [];

function deriveTokens(id, src) {
    const text0 = src['text-color'] ?? '#f3f4f3';
    const panel0 = src['modal-body-color'] ?? src['body-color'] ?? '#1a1424';
    // Dark scheme when light text reads better on the panel than dark text would.
    const scheme = contrast('#ffffff', panel0) >= contrast('#000000', panel0) ? 'dark' : 'light';
    const dir = scheme === 'dark' ? 1 : -1;
    const extreme = scheme === 'dark' ? '#ffffff' : '#000000';

    // A surface that even pure white/black text cannot reach 7:1 on (a light card in a dark theme,
    // a mid-tone orange panel...) has its lightness moved away from the text, hue kept. Logged.
    const fixSurface = (token, hex) => {
        if (contrast(extreme, hex) >= 7.5) return hex;
        const out = searchLightness(hex, [extreme], 8, -dir) ?? (scheme === 'dark' ? '#000000' : '#ffffff');
        replaced.push({ themeId: id, token, from: hex, to: out });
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
    // Top of the accent block's sheen: a lighter, slightly richer acc, but never so light that the
    // block's white label stops reading where it already did.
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

    const textSurfaces = [panel, card, inset, body];
    const text = ensureText(id, 'text', text0, textSurfaces, 7, dir);
    const heading = ensureText(id, 'heading', scheme === 'dark' ? '#ffffff' : shift(text, -0.1), [panel, card, body], 7, dir);

    // modal-text-color is the dimmer copy colour; when a theme set it brighter than (or equal to)
    // the body text, derive a dimmer one from the text instead.
    const modalText = src['modal-text-color'];
    const dimmer = modalText && (scheme === 'dark' ? luminance(modalText) < luminance(text) * 0.85 : luminance(modalText) > luminance(text) * 1.3);
    const mutedSeed = dimmer ? modalText : mix(text, panel, 0.3);
    const muted = ensureText(id, 'muted', mutedSeed, [panel, card, inset, body, nav], 4.5, dir);
    const accText = ensureText(id, 'acc-text', src['warning-normal'] ?? accHi, [panel, card, inset, body, nav], 4.5, dir);
    const name = ensureText(id, 'name', priHi, [card, panel], 4.5, dir);

    /** White if it reads on every given fill, else the theme's dark text nudged until it does. */
    const onFill = (token, fills) => {
        if (minContrast('#ffffff', fills) >= 4.5) return '#ffffff';
        const dark = scheme === 'dark' ? body : heading;
        const darkOk = searchLightness(dark, fills, 4.5, -1);
        if (darkOk) return darkOk;
        return ensureText(id, token, '#ffffff', fills, 4.5, 1);
    };

    const tokens = {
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
        const fill = semanticOrFallback(role, src[`${role}-normal`]);
        const inkSeed = fill === src[`${role}-normal`] ? (scheme === 'dark' ? (src[`${role}-light`] ?? fill) : (src[`${role}-darker`] ?? fill)) : fill;
        tokens[role] = fill;
        tokens[`on-${role}`] = onFill(`on-${role}`, [fill]);
        tokens[`${role}-ink`] = ensureText(id, `${role}-ink`, inkSeed, [panel, card, inset], 4.5, dir);
    }
    return { scheme, tokens };
}

// ─────────────────────────────── main ──────────────────────────────

const files = readdirSync(sourceDir).filter((f) => f.endsWith('.css'));
const themes = [];
for (const file of files) {
    const id = basename(file, '.css');
    const src = parseThemeFile(readFileSync(join(sourceDir, file), 'utf8'));
    const { scheme, tokens } = deriveTokens(id, src);
    const meta = META[id] ?? { name: id, featured: false };
    themes.push({ id, name: meta.name, featured: meta.featured, scheme, aliasOf: null, source: file, tokens });
}
themes.sort((a, b) => {
    const ia = ORDER.indexOf(a.id);
    const ib = ORDER.indexOf(b.id);
    return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
});
// Identical themes become aliases of the first-listed twin (the id keeps working, the gallery shows one).
const byPrint = new Map();
for (const t of themes) {
    const key = JSON.stringify(t.tokens);
    if (byPrint.has(key)) t.aliasOf = byPrint.get(key);
    else {
        byPrint.set(key, t.id);
        t.aliasOf = null;
    }
}

const header = `/**
 * GENERATED by src/renderer/scripts/generate-themes.mjs from src/renderer/scripts/theme-sources/*.css.
 * Do not edit by hand; re-run the script instead.
 */
import type { ThemeDefinition } from './types';

export const GENERATED_THEMES: readonly ThemeDefinition[] = `;
writeFileSync(outFile, `${header}${JSON.stringify(themes, null, 4)} as const;\n`);
console.log(`Wrote ${themes.length} themes to ${outFile}\n`);
for (const t of themes) {
    const k = t.tokens;
    console.log(
        `${t.id.padEnd(14)} ${t.scheme.padEnd(5)} ${(t.aliasOf ? `= ${t.aliasOf}` : '').padEnd(12)} text/panel=${contrast(k.text, k.panel).toFixed(1)} muted/panel=${contrast(k.muted, k.panel).toFixed(1)} acc-text/nav=${contrast(k['acc-text'], k.nav).toFixed(1)} on-acc=${contrast(k['on-acc'], k.acc).toFixed(1)}`,
    );
}
console.log('\nSurfaces moved in lightness so text can reach 7:1:');
for (const r of replaced) console.log(`  ${r.themeId.padEnd(14)} ${r.token.padEnd(6)} ${r.from} → ${r.to}`);
console.log('\nText nudged for contrast:');
for (const n of nudges) console.log(`  ${n.themeId.padEnd(14)} ${n.token.padEnd(12)} ${n.from} → ${n.to} (${n.ratio.toFixed(2)}:1${n.reached ? '' : ', best possible'})`);
