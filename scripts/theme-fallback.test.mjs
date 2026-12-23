/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* scripts/theme-fallback.test.mjs
* 
* Tests for the fallback colours in styles.css staying in sync with the app theme's colour tokens.
* 
*/
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'renderer', 'src');

describe('styles.css fallback colours', () => {
    it("match the default 'modhub' theme, so the first paint is right", () => {
        const css = readFileSync(join(SRC, 'styles.css'), 'utf8');
        const start = css.indexOf(':root {');
        const root = css.slice(start, css.indexOf('}', start));
        const fallback = Object.fromEntries([...root.matchAll(/--c-([a-z0-9-]+):\s*(#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]));
        const generated = readFileSync(join(SRC, 'theme', 'themes.generated.ts'), 'utf8');
        const modhub = JSON.parse(/"tokens": (\{[^}]*\})/.exec(generated)[1]);
        expect(fallback).toEqual(modhub);
    });
});
