/**
 * Writes resources/games/game.schema.json from the zod schema in src/main/games/catalog/schema.ts.
 *
 *   yarn gen:schema            (or: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/generate-game-schema.mjs)
 *   node scripts/generate-game-schema.mjs --check   exits 1 when the checked-in file is out of date
 *
 * Needs a node that runs TypeScript directly (22.18+ / 23.6+); schema.ts only imports zod at runtime.
 * The vitest test "game.schema.json is generated from the zod schema" does the same check, and
 * rewrites the file when run with UPDATE_SCHEMA=1.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const target = join(root, 'resources', 'games', 'game.schema.json');
const { gameConfigJsonSchemaText } = await import('../src/main/games/catalog/schema.ts');
const text = gameConfigJsonSchemaText();

let current = null;
try {
    current = readFileSync(target, 'utf8').replace(/\r\n/g, '\n');
} catch {
    // first run
}

if (process.argv.includes('--check')) {
    if (current !== text) {
        console.error(`${target} is out of date. Run: yarn gen:schema`);
        process.exit(1);
    }
    console.log('game.schema.json is up to date');
} else if (current === text) {
    console.log('game.schema.json is already up to date');
} else {
    writeFileSync(target, text, 'utf8');
    console.log(`wrote ${target}`);
}
