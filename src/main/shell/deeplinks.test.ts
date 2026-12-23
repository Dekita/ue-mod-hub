/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/shell/deeplinks.test.ts
* 
* Tests for finding nxm:// links in a command line.
* 
*/
import { describe, expect, it } from 'vitest';
import { findNxmArg } from './deeplinks';

const link = 'nxm://palworld/mods/2017/files/8213?key=abc&expires=1735734581&user_id=1';

describe('findNxmArg', () => {
    it('finds the link wherever it is in argv', () => {
        expect(findNxmArg(['C:\\App\\UE Mod Hub.exe', link])).toBe(link);
        expect(findNxmArg(['UE Mod Hub.exe', '--allow-file-access-from-files', link, '--original-process-start-time=1'])).toBe(link);
        expect(findNxmArg([link, 'other'])).toBe(link);
    });

    it('is case-insensitive on the scheme and strips quotes', () => {
        expect(findNxmArg(['app.exe', `"NXM://palworld/mods/1/files/2"`])).toBe('NXM://palworld/mods/1/files/2');
    });

    it('returns null when there is no nxm link', () => {
        expect(findNxmArg([])).toBeNull();
        expect(findNxmArg(['app.exe', '--flag', 'https://example.com', 'nxm:/broken'])).toBeNull();
        expect(findNxmArg(['app.exe', `nxm://${'a'.repeat(5000)}`])).toBeNull();
    });
});
