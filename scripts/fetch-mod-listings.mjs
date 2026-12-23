#!/usr/bin/env node
/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* scripts/fetch-mod-listings.mjs
* 
* Fetches file listings of top Nexus Mods uploads for each built-in game as fixtures for install-rule
* tests.
*
* Saves what is inside the most-downloaded mods of every built-in game, as test fixtures for the
* install rules (src/main/mods/plan/listings.test.ts). Only file paths and sizes are stored, nothing is
* downloaded: the public Nexus Mods GraphQL API lists the contents of uploaded files. No API key
* or user data is sent.
*
*   yarn fetch:listings [--count 25] [--game palworld]
*
* Writes src/main/mods/testing/listings/<game key>.json. Re-run it to refresh the fixtures, then
* review the snapshot diff of `yarn test`.
*
*/
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const GAMES_DIR = join(ROOT, 'resources', 'games');
const OUT_DIR = join(ROOT, 'src', 'main', 'mods', 'testing', 'listings');
const URL = 'https://api.nexusmods.com/v2/graphql';
/** Mods with more files than this are left out (they are rarely shaped differently, and bloat the fixtures). */
const MAX_FILES = 400;
const DELAY_MS = 250;

const args = process.argv.slice(2);
const option = (name, fallback) => {
    const at = args.indexOf(`--${name}`);
    return at === -1 ? fallback : args[at + 1];
};
const COUNT = Number(option('count', '25'));
const ONLY = option('game', null);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function gql(query, variables) {
    for (let attempt = 1; ; attempt++) {
        const response = await fetch(URL, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'user-agent': 'ue-mod-hub-fixture-script/1.0' },
            body: JSON.stringify({ query, variables }),
        });
        if (response.status === 429 && attempt < 5) {
            await sleep(5000 * attempt);
            continue;
        }
        const json = await response.json();
        if (json.errors) throw new Error(JSON.stringify(json.errors).slice(0, 400));
        await sleep(DELAY_MS);
        return json.data;
    }
}

const TOP_MODS = `query($game: String!, $count: Int!) {
  mods(filter: { gameDomainName: [{ value: $game, op: EQUALS }] }, sort: [{ downloads: { direction: DESC } }], count: $count) {
    nodes { modId name gameId adultContent }
  }
}`;
const MOD_FILES = `query($mod: ID!, $game: ID!) { modFiles(modId: $mod, gameId: $game) { fileId name category primary date } }`;
const CONTENTS = `query($file: Int!, $game: Int!, $offset: Int!) {
  modFileContents(filter: { fileId: [{ value: $file, op: EQUALS }], gameId: [{ value: $game, op: EQUALS }] }, count: 100, offset: $offset) {
    totalCount
    nodes { ... on ModFileContent { filePath fileSize } }
  }
}`;

/** The file a player most likely installs: the primary main file, else the newest main file. */
function mainFile(files) {
    const main = files.filter((f) => f.category === 'MAIN');
    return main.find((f) => f.primary) ?? main.sort((a, b) => b.date - a.date)[0] ?? null;
}

async function contentsOf(fileId, gameId) {
    const out = [];
    for (let offset = 0; ; offset += 100) {
        const page = (await gql(CONTENTS, { file: fileId, game: gameId, offset })).modFileContents;
        if (page.totalCount > MAX_FILES) return null;
        for (const node of page.nodes) out.push([String(node.filePath).replace(/\\/g, '/').replace(/^\/+/, ''), Number(node.fileSize)]);
        if (out.length >= page.totalCount || page.nodes.length === 0) return out;
    }
}

async function fetchGame(key, slug) {
    const mods = [];
    const top = (await gql(TOP_MODS, { game: slug, count: COUNT })).mods.nodes;
    for (const mod of top) {
        if (mod.adultContent) continue;
        const file = mainFile((await gql(MOD_FILES, { mod: String(mod.modId), game: String(mod.gameId) })).modFiles);
        if (!file) continue;
        const files = await contentsOf(file.fileId, mod.gameId);
        if (!files || files.length === 0) continue;
        files.sort((a, b) => a[0].localeCompare(b[0]));
        mods.push({ modId: mod.modId, fileId: file.fileId, name: mod.name, files });
        process.stdout.write('.');
    }
    process.stdout.write('\n');
    return { game: key, nexusSlug: slug, fetchedAt: new Date().toISOString().slice(0, 10), mods };
}

await mkdir(OUT_DIR, { recursive: true });
for (const key of (await readdir(GAMES_DIR, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name)) {
    if (ONLY && key !== ONLY) continue;
    let config;
    try {
        config = JSON.parse(await readFile(join(GAMES_DIR, key, 'game.json'), 'utf8'));
    } catch {
        continue;
    }
    if (!config.nexusSlug) continue;
    process.stdout.write(`${key} (${config.nexusSlug}) `);
    try {
        const listing = await fetchGame(key, config.nexusSlug);
        await writeFile(join(OUT_DIR, `${key}.json`), `${JSON.stringify(listing, null, 1)}\n`);
    } catch (error) {
        console.error(`\n${key}: ${error.message}`);
    }
}
