/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* scripts/gen-fonts.test.mjs
* 
* Tests that the generated fonts.css matches the font presets and the bundled font files.
* 
*/
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FONTS_CSS, buildFontsCss } from './gen-fonts.mjs';

describe('fonts.css', () => {
    it('is up to date with FONT_PRESETS and public/fonts (run `yarn gen:fonts`)', () => {
        expect(readFileSync(FONTS_CSS, 'utf8').replace(/\r\n/g, '\n')).toBe(buildFontsCss());
    });
});
