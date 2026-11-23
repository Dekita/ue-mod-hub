/**
 * Generates src/renderer/src/theme/themes.generated.ts from the original theme files in
 * src/renderer/scripts/theme-sources/*.css.
 *
 * The legacy files only define `--dek-*` colour variables and many combinations had poor contrast
 * (or "danger" colours that were green). This script keeps each theme's character (hue and tint of
 * the surfaces, accent colours) but derives a consistent surface ladder and guarantees WCAG contrast:
 *   - body text ≥ 7:1, secondary text ≥ 5.5:1, subtle text ≥ 4.5:1 on every surface level
 *   - text on accent fills ≥ 4.5:1, accent-coloured text ≥ 4.5:1 on raised surfaces
 *   - success/warning/danger keep the legacy colour only when its hue reads as that meaning.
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
        if (/^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(value)) return value.toLowerCase();
        return null;
    };
    const out = {};
    for (const key of Object.keys(vars)) {
        const v = resolveVar(vars[key]);
        if (v) out[key] = v;
    }
    return out;
}

// ─────────────────────────── colour maths ──────────────────────────

function hexToRgb(hex) {
    let h = hex.slice(1);
    if (h.length === 3) h = [...h].map((c) => c + c).join('');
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

/** Moves lightness towards `direction` (+1 lighter, -1 darker) until contrast against every bg ≥ target. */
function ensureContrast(hex, backgrounds, target, direction) {
    const base = hexToOklch(hex);
    const ok = (h) => backgrounds.every((bg) => contrast(h, bg) >= target);
    if (ok(hex)) return hex;
    const end = direction > 0 ? 1 : 0;
    let lo = base.l;
    let hi = end;
    let best = oklchToHex({ ...base, l: end });
    for (let i = 0; i < 30; i++) {
        const mid = (lo + hi) / 2;
        const candidate = oklchToHex({ ...base, l: mid });
        if (ok(candidate)) {
            best = candidate;
            hi = mid;
        } else lo = mid;
    }
    return best;
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const lerp = (a, b, t) => a + (b - a) * t;
const shift = (hex, dl) => {
    const c = hexToOklch(hex);
    return oklchToHex({ ...c, l: clamp(c.l + dl, 0, 1) });
};

// ───────────────────────────── derivation ──────────────────────────

/** Hue ranges (OKLCH degrees) that read as the semantic meaning. */
const SEMANTIC_HUES = {
    success: [[115, 185]],
    warning: [[45, 110]],
    danger: [[0, 40], [340, 360]],
};
const FALLBACK = { success: '#3f9a52', warning: '#d0952b', danger: '#d1434f', info: '#4a8fd6' };

function semanticOrFallback(role, hex) {
    if (!hex) return FALLBACK[role];
    const ranges = SEMANTIC_HUES[role];
    if (!ranges) return hex;
    const { c, h } = hexToOklch(hex);
    if (c < 0.05) return FALLBACK[role];
    return ranges.some(([a, b]) => h >= a && h <= b) ? hex : FALLBACK[role];
}

function deriveTokens(src) {
    const body = src['body-color'] ?? '#1f1929';
    const text = src['text-color'] ?? '#f3f4f3';
    const scheme = luminance(text) > luminance(body) ? 'dark' : 'light';
    const tint = hexToOklch(body);
    const hue = tint.h;
    const chroma = Math.min(tint.c, scheme === 'dark' ? 0.055 : 0.035);
    const surf = (l, cScale = 1) => oklchToHex({ l, c: chroma * cScale, h: hue });

    let s;
    if (scheme === 'dark') {
        const base = clamp(tint.l, 0.19, 0.25);
        s = {
            'surface-0': surf(base - 0.04, 0.9),
            'surface-1': surf(base),
            'surface-2': surf(base + 0.045),
            'surface-3': surf(base + 0.09),
            line: surf(base + 0.085, 0.8),
            'line-strong': surf(base + 0.17, 0.7),
        };
    } else {
        const base = clamp(tint.l, 0.9, 0.95);
        s = {
            'surface-0': surf(base),
            'surface-1': surf(Math.min(0.995, base + 0.04), 0.6),
            'surface-2': surf(base - 0.035),
            'surface-3': surf(Math.min(1, base + 0.05), 0.4),
            line: surf(base - 0.11, 0.9),
            'line-strong': surf(base - 0.24, 0.9),
        };
    }
    const surfaces = [s['surface-0'], s['surface-1'], s['surface-2'], s['surface-3']];
    const towardsText = scheme === 'dark' ? 1 : -1;

    const fg = ensureContrast(text, surfaces, 7, towardsText);
    const fgC = hexToOklch(fg);
    const s1 = hexToOklch(s['surface-1']);
    const fgMuted = ensureContrast(oklchToHex({ ...fgC, l: lerp(fgC.l, s1.l, 0.3) }), surfaces, 5.5, towardsText);
    const fgSubtle = ensureContrast(oklchToHex({ ...fgC, l: lerp(fgC.l, s1.l, 0.5) }), surfaces, 4.5, towardsText);

    const tokens = { ...s, fg, 'fg-muted': fgMuted, 'fg-subtle': fgSubtle };

    const roles = {
        primary: [src['primary-normal'], src['primary-light'], src['primary-darker']],
        secondary: [src['secondary-normal'], src['secondary-light'], src['secondary-darker']],
        info: [src['info-normal'], src['info-light'], src['info-darker']],
        success: [src['success-normal'], src['success-light'], src['success-darker']],
        warning: [src['warning-normal'], src['warning-light'], src['warning-darker']],
        danger: [src['danger-normal'], src['danger-light'], src['danger-darker']],
    };
    for (const [role, [normal, light, darker]] of Object.entries(roles)) {
        const sem = semanticOrFallback(role, normal ?? FALLBACK[role] ?? '#3b72c2');
        const usedFallback = sem !== normal;
        let fill = sem;
        // Very low chroma accents look like disabled controls; give them some colour back.
        const fc = hexToOklch(fill);
        if (role === 'primary' && fc.c < 0.03) fill = oklchToHex({ ...fc, c: 0.06 });
        const white = '#ffffff';
        const dark = scheme === 'dark' ? oklchToHex({ l: 0.16, c: chroma, h: hue }) : '#111114';
        let on;
        const whiteFill = ensureContrast(fill, [white], 4.5, -1);
        if (hexToOklch(fill).l - hexToOklch(whiteFill).l <= 0.12) {
            fill = whiteFill;
            on = white;
        } else {
            fill = ensureContrast(fill, [dark], 4.5, 1);
            on = dark;
        }
        const onIsWhite = on === white;
        const strong = shift(fill, onIsWhite ? -0.05 : 0.05);
        // Accent fills must also stand out from the surfaces they sit on.
        const inkSeed = usedFallback ? sem : scheme === 'dark' ? (light ?? sem) : (darker ?? sem);
        const ink = ensureContrast(inkSeed, surfaces, 4.5, towardsText);
        tokens[role] = fill;
        tokens[`${role}-strong`] = strong;
        tokens[`on-${role}`] = on;
        tokens[`${role}-ink`] = ink;
    }
    tokens.focus = ensureContrast(tokens['primary-ink'], surfaces, 3, towardsText);
    return { scheme, tokens };
}

// ─────────────────────────────── main ──────────────────────────────

const files = readdirSync(sourceDir).filter((f) => f.endsWith('.css'));
const themes = [];
for (const file of files) {
    const id = basename(file, '.css');
    const src = parseThemeFile(readFileSync(join(sourceDir, file), 'utf8'));
    const { scheme, tokens } = deriveTokens(src);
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
 * GENERATED by src/renderer/scripts/generate-themes.mjs from legacy/renderer/public/themes/*.css.
 * Do not edit by hand; re-run the script instead.
 */
import type { ThemeDefinition } from './types';

export const GENERATED_THEMES: readonly ThemeDefinition[] = `;
writeFileSync(outFile, `${header}${JSON.stringify(themes, null, 4)} as const;\n`);
console.log(`Wrote ${themes.length} themes to ${outFile}`);
for (const t of themes) {
    console.log(
        `${t.id.padEnd(14)} ${t.scheme.padEnd(5)} ${t.aliasOf ? `alias of ${t.aliasOf}` : ''}  fg/s2=${contrast(t.tokens.fg, t.tokens['surface-2']).toFixed(1)} subtle/s3=${contrast(t.tokens['fg-subtle'], t.tokens['surface-3']).toFixed(1)} on-primary=${contrast(t.tokens['on-primary'], t.tokens.primary).toFixed(1)}`,
    );
}
