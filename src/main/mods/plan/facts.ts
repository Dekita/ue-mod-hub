/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/mods/plan/facts.ts
* 
* Scans an extracted archive's files and turns them into facts the install rules can match on.
* 
* Code that reads an extracted archive's files and turns what it finds into facts the install
* rules can match on (see rule-engine.ts `ArchiveFacts`). Anything a rule would need to compute
* belongs here, not in the rule vocabulary.
* 
*/
import { join } from 'node:path';
import type { ArchiveEntry } from '@shared/types';
import { SCANNED_PAK, hasLogicModMarker } from './marker';
import type { ArchiveFacts } from './rule-engine';

export const NO_FACTS: ArchiveFacts = { logicModMarker: false };

/** Facts for the files of an archive extracted into `dir` (entries as listed relative to it). */
export async function scanFacts(dir: string, entries: readonly ArchiveEntry[], signal?: AbortSignal): Promise<ArchiveFacts> {
    const paks = entries.filter((e) => !e.isDirectory && SCANNED_PAK.test(e.path)).map((e) => join(dir, ...e.path.split('/')));
    return { logicModMarker: await hasLogicModMarker(paks, signal) };
}
