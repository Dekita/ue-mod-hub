/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/games/testing/builtin-catalog.ts
* 
* Test-only module that loads the built-in game catalog from resources/games.
* 
* Test-only: the built-in game catalog loaded from <repo>/resources/games. Never imported by app code.
* 
*/
import { join } from 'node:path';
import type { GameDefinition } from '@shared/types';
import { loadGameCatalog } from '../catalog/loader';

export const BUILTIN_GAMES_DIR = join(process.cwd(), 'resources', 'games');

export const GAME_CATALOG: readonly GameDefinition[] = loadGameCatalog(BUILTIN_GAMES_DIR).games;

