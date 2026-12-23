/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/shared/placement-groups.ts
* 
* Groups an install plan's files by the rule that placed them for the install log and preview.
* 
* Grouping of an install plan's files by the rule that placed them, for the install log and the preview.
* 
*/
import type { PlacedFile } from './types';
import { dirOf } from './rel-path';

export interface PlacementGroup {
    rule: string;
    count: number;
    /** Deepest folder (relative to the game install dir) holding every file of the group; '' = the install dir. */
    folder: string;
}


function commonFolder(a: string, b: string): string {
    const x = a.split('/');
    const y = b.split('/');
    let n = 0;
    while (n < x.length && n < y.length && x[n]!.toLowerCase() === y[n]!.toLowerCase()) n++;
    return x.slice(0, n).join('/');
}

/** One group per rule, in the order the rules first placed a file. */
export function placementGroups(files: readonly Pick<PlacedFile, 'dest' | 'rule'>[]): PlacementGroup[] {
    const groups = new Map<string, PlacementGroup>();
    for (const file of files) {
        const folder = dirOf(file.dest);
        const group = groups.get(file.rule);
        if (group) {
            group.count++;
            group.folder = commonFolder(group.folder, folder);
        } else {
            groups.set(file.rule, { rule: file.rule, count: 1, folder });
        }
    }
    return [...groups.values()];
}
