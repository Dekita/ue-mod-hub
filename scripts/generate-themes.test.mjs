/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* scripts/generate-themes.test.mjs
* 
* Tests that the generated themes file is up to date with its CSS theme sources.
* 
*/
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { THEMES_FILE, buildThemesFile } from './generate-themes.mjs';

describe('themes.generated.ts', () => {
    it('is up to date with scripts/theme-sources and theme/derive.ts (run `yarn gen:themes`)', () => {
        expect(readFileSync(THEMES_FILE, 'utf8').replace(/\r\n/g, '\n')).toBe(buildThemesFile().text);
    });
});
