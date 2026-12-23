/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* aliases.ts
* 
* Import path aliases shared by electron.vite.config.ts, vite.web.config.ts and vitest.config.ts.
* 
* The TypeScript side of the same aliases is the `paths` list in tsconfig.node.json and
* tsconfig.web.json (JSON cannot import this file), so keep the two in step.
* 
*/
import { resolve } from 'node:path';

const fromRoot = (path: string): string => resolve(import.meta.dirname, path);

const shared = { '@shared': fromRoot('src/shared') };

/** Main process: shared code and its own folder. */
export const mainAliases = { ...shared, '@main': fromRoot('src/main') };

/** Preload: shared code only. */
export const preloadAliases = { ...shared };

/** Renderer (the app and the `dev:web` mock): shared code, its own src and the built-in game configs. */
export const rendererAliases = { ...shared, '@': fromRoot('src/renderer/src'), '@games': fromRoot('resources/games') };

/** Tests cover every process, so they get all of them. */
export const allAliases = { ...mainAliases, ...rendererAliases };
