/** Runtime colour tokens a theme sets on :root (as `--c-<token>`). Consumed by Tailwind via @theme. */
export const THEME_TOKENS = [
    'surface-0',
    'surface-1',
    'surface-2',
    'surface-3',
    'line',
    'line-strong',
    'fg',
    'fg-muted',
    'fg-subtle',
    'primary',
    'primary-strong',
    'on-primary',
    'primary-ink',
    'secondary',
    'secondary-strong',
    'on-secondary',
    'secondary-ink',
    'info',
    'info-strong',
    'on-info',
    'info-ink',
    'success',
    'success-strong',
    'on-success',
    'success-ink',
    'warning',
    'warning-strong',
    'on-warning',
    'warning-ink',
    'danger',
    'danger-strong',
    'on-danger',
    'danger-ink',
    'focus',
] as const;

export type ThemeToken = (typeof THEME_TOKENS)[number];

export interface ThemeDefinition {
    id: string;
    name: string;
    /** Shown in the main gallery (was in the legacy picker). Others are under "More themes". */
    featured: boolean;
    scheme: 'dark' | 'light';
    /** Identical to another theme; the id still resolves but the gallery hides it. */
    aliasOf: string | null;
    /** Legacy file it was generated from. */
    source: string;
    tokens: Readonly<Record<ThemeToken, string>>;
}
