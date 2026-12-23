/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/shell/main-scroll.ts
* 
* Exposes the id and lookup of the main scroll container element of the app shell.
* 
*/
/** The app's one scrolling area (AppLayout's <main>); lists that page as you scroll observe it. */
export const MAIN_SCROLL_ID = 'main-scroll';

export const mainScrollRoot = (): HTMLElement | null => document.getElementById(MAIN_SCROLL_ID);
