#!/usr/bin/env node
/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* scripts/build-config-index.mjs
*
* Zips each game config in resources/games for the GitHub download and writes resources/config-index.json.
*
*   yarn build:configs
*
* Writes release/configs/<key>.zip (each holds the config's folder, as the app exports one) and
* sets each entry's `github` (download link and SHA-256) and `name` in resources/config-index.json.
* What is set by hand is kept: `nexus` (the config's page on Nexus Mods, where the app gets it from
* when it is there), `picture`, and entries for configs that are not in resources/games.
*
* Then upload the zips to the "configs" release, replacing the old ones:
*
*   gh release upload configs release/configs/*.zip --clobber
*
* and commit the index to the default branch: the app reads it from there (CONFIG_INDEX_URL). The
* SHA-256 is of these zips: upload the ones this run made, together with the index it wrote.
*
*/
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sevenZip from '7zip-bin';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const GAMES_DIR = join(ROOT, 'resources', 'games');
const INDEX_FILE = join(ROOT, 'resources', 'config-index.json');
const OUT_DIR = join(ROOT, 'release', 'configs');
const RELEASE_URL = 'https://github.com/dekita/ue-mod-hub/releases/download/configs';
/** The files a config archive may hold (games/catalog/user-configs.ts isConfigFile; README.md is left out, as on export). */
const CONFIG_FILE = /^(game\.json|theme\.css|[^/\\]+\.(webp|png|jpe?g))$/i;

const readIndex = () => {
    if (!existsSync(INDEX_FILE)) return { format: 'uemodhub.config-index', version: 1, games: [] };
    return JSON.parse(readFileSync(INDEX_FILE, 'utf8'));
};

const index = readIndex();
const byKey = new Map(index.games.map((entry) => [entry.key, entry]));
rmSync(OUT_DIR, { recursive: true, force: true });
mkdirSync(OUT_DIR, { recursive: true });

const keys = readdirSync(GAMES_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(GAMES_DIR, entry.name, 'game.json')))
    .map((entry) => entry.name)
    .sort();

for (const key of keys) {
    const folder = join(GAMES_DIR, key);
    const files = readdirSync(folder).filter((name) => CONFIG_FILE.test(name)).sort();
    const zip = join(OUT_DIR, `${key}.zip`);
    execFileSync(sevenZip.path7za, ['a', '-tzip', '-mx=9', '-bd', '-bso0', zip, ...files.map((name) => `${key}/${name}`)], { cwd: GAMES_DIR, stdio: 'inherit' });
    const sha256 = createHash('sha256').update(readFileSync(zip)).digest('hex');
    const name = JSON.parse(readFileSync(join(folder, 'game.json'), 'utf8')).name;
    const previous = byKey.get(key) ?? { key, nexus: null, picture: null };
    byKey.set(key, { ...previous, key, name, github: { url: `${RELEASE_URL}/${key}.zip`, sha256 } });
    console.log(`${key}: ${files.length} file(s), ${sha256.slice(0, 12)}…`);
}

const games = [...byKey.values()]
    .map(({ key, name, nexus = null, github = null, picture = null }) => ({ key, name, nexus, github, picture }))
    .sort((a, b) => a.name.localeCompare(b.name));
writeFileSync(INDEX_FILE, `${JSON.stringify({ format: 'uemodhub.config-index', version: 1, games }, null, 4)}\n`);
console.log(`\nWrote ${games.length} entries to resources/config-index.json and ${keys.length} zip(s) to release/configs.`);
console.log('Upload them with: gh release upload configs release/configs/*.zip --clobber');
