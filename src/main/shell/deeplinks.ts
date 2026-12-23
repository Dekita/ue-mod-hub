/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/shell/deeplinks.ts
* 
* Finds an nxm:// link among command-line arguments with a pure function.
* 
* nxm:// link discovery in a command line. Pure.
* 
*/

const NXM_PREFIX = 'nxm://';
const MAX_URL_LENGTH = 4096;

/**
 * The first argument that is an nxm:// link, wherever it is in argv (Chromium may append switches
 * after it, so it is not necessarily last). Surrounding quotes are stripped.
 */
export function findNxmArg(argv: readonly string[]): string | null {
    for (const raw of argv) {
        if (typeof raw !== 'string') continue;
        const arg = raw.trim().replace(/^"(.*)"$/, '$1');
        if (arg.length > MAX_URL_LENGTH) continue;
        if (arg.slice(0, NXM_PREFIX.length).toLowerCase() === NXM_PREFIX) return arg;
    }
    return null;
}
