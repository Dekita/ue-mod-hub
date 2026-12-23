/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/shared/install-rules.ts
* 
* Defines the install rule vocabulary shared by the game config schema and the mod rule engine.
* 
* Vocabulary of the install rules a game.json may contain, shared by the config schema (games)
* and the rule engine (mods), so neither has to import the other. Pure.
* 
*/
import type { InstallFact } from './types';

/** Facts code works out from an archive's files that rules can match on. */
export const FACT_NAMES: readonly InstallFact[] = ['logicModMarker'];

/** Loader kinds a rule can say a mod needs; anything else names one of the game's frameworks. */
export const LOADER_NEEDS = ['ue4ss', 'dna'] as const;

/** A plain relative sub-folder: names separated by "/", no "..", no drive or leading slash. */
export function isPlainSubPath(sub: string): boolean {
    if (sub === '' || sub.length > 200 || sub.startsWith('/') || sub.endsWith('/')) return false;
    return sub.split('/').every((part) => /^[A-Za-z0-9_~][A-Za-z0-9_\-. ~]{0,63}$/.test(part) && part !== '..' && !/[. ]$/.test(part));
}
