/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/shared/theme-colours.ts
*
* The `--dek-*` colours the game-config editor offers: the ones the app's theme is built from.
*
*/
export const THEME_COLOUR_VARS = [
    '--dek-body-color',
    '--dek-text-color',
    '--dek-modal-body-color',
    '--dek-modal-text-color',
    '--dek-modal-border-color',
    '--dek-card-body-color',
    '--dek-info-normal',
    '--dek-primary-normal',
    '--dek-primary-light',
    '--dek-success-normal',
    '--dek-success-darker',
    '--dek-warning-normal',
] as const;
export type ThemeColourVar = (typeof THEME_COLOUR_VARS)[number];

