/** Test-only: the built-in game catalog loaded from <repo>/resources/games. Never imported by app code. */
import { join } from 'node:path';
import type { GameDefinition } from '@shared/types';
import { loadGameCatalog } from '../catalog/loader';

export const BUILTIN_GAMES_DIR = join(process.cwd(), 'resources', 'games');

export const GAME_CATALOG: readonly GameDefinition[] = loadGameCatalog({ builtinRoot: BUILTIN_GAMES_DIR, userRoot: null }).games;

