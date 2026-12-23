/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/theme/types.ts
* 
* Defines the theme token list and the theme definition types used for runtime colour theming.
* 
*/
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
