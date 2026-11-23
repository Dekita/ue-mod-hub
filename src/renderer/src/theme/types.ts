/**
 * Runtime colour tokens a theme sets on :root (as `--c-<token>`). Consumed by Tailwind via @theme
 * (bg-panel, text-muted, border-edge…). See src/renderer/DESIGN.md for what each one is for.
 */
export const THEME_TOKENS = [
    'body',
    'text',
    'heading',
    'muted',
    'panel',
    'card',
    'edge',
    'edge2',
    'inset',
    'nav',
    'bar',
    'on-bar',
    'pri',
    'pri-hi',
    'on-pri',
    'acc',
    'acc-hi',
    'acc-lo',
    'on-acc',
    'acc-text',
    'name',
    'success',
    'on-success',
    'success-ink',
    'warning',
    'on-warning',
    'warning-ink',
    'danger',
    'on-danger',
    'danger-ink',
    'info',
    'on-info',
    'info-ink',
] as const;

export type ThemeToken = (typeof THEME_TOKENS)[number];

/**
 * Older token names the pages still use. Each resolves to a current token, so a scoped preview
 * (themeStyle) and :root (styles.css) agree. New code should use the current names.
 */
export const LEGACY_TOKEN_ALIASES = {
    'surface-0': 'body',
    'surface-1': 'panel',
    'surface-2': 'card',
    'surface-3': 'edge',
    line: 'edge',
    'line-strong': 'edge',
    fg: 'text',
    'fg-muted': 'muted',
    'fg-subtle': 'muted',
    primary: 'pri',
    'primary-strong': 'pri',
    'on-primary': 'on-pri',
    'primary-ink': 'acc-text',
    secondary: 'acc',
    'secondary-strong': 'acc-lo',
    'on-secondary': 'on-acc',
    'secondary-ink': 'acc-text',
    'success-strong': 'success',
    'warning-strong': 'warning',
    'danger-strong': 'danger',
    'info-strong': 'info',
    focus: 'acc-text',
} as const satisfies Record<string, ThemeToken>;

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
