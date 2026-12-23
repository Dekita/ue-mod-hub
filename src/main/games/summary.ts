/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/games/summary.ts
* 
* Builds the listed summary of a managed game from its full game record.
* 
*/
import type { ManagedGame } from '@shared/types';
import type { GameSummary } from '../core';

/** The summary of a listed game (fakes in tests build their summaries from a game list). */
export const summaryOfManaged = (game: ManagedGame): GameSummary => ({
    id: game.id,
    gameKey: game.gameKey,
    platform: game.platform,
    variant: game.variant,
    name: game.name,
    nexusSlug: game.nexusSlug,
    appNexusModId: game.appNexusModId ?? null,
    custom: game.custom,
    path: game.path,
    loaders: game.modloaders.map((status) => status.kind),
});
