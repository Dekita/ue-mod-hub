/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* scripts/build-linux.mjs
*
* Builds the Linux AppImage inside a Docker container, so it can be built from Windows
* (electron-builder only packs an AppImage on Linux). Needs Docker installed and running.
*
*   yarn dist:linux       builds release/*.AppImage and release/latest-linux.yml
*   yarn release:linux    builds them and uploads them to the GitHub release for this version
*                         (the same draft `yarn release` uploads the Windows files to; needs GH_TOKEN)
*
* The project folder is mounted read-only. The container copies it (without node_modules and
* build output), installs, builds and packs its own copy, then copies the results to release/.
*
*/
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const IMAGE = 'node:24';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUTPUT = join(ROOT, 'release');
const publish = process.argv.includes('--publish');

if (publish && !process.env.GH_TOKEN) {
    console.error('GH_TOKEN must be set to upload the Linux build.');
    process.exit(1);
}

const EXCLUDE = ['./node_modules', './build', './release', './build-output', './dist', './.git', './cache', './ModHubCache', './ModCache', './app'];

// Runs inside the container.
const STEPS = [
    'mkdir /work',
    `tar -C /src ${EXCLUDE.map((path) => `--exclude=${path}`).join(' ')} -cf - . | tar -C /work -xf -`,
    'cd /work',
    'yarn install --frozen-lockfile --network-timeout 600000',
    // 7zip-bin ships its Linux 7za without the execute bit, and an AppImage is read-only, so it is set here.
    'chmod +x node_modules/7zip-bin/linux/x64/7za',
    'yarn build',
    `npx electron-builder --linux --publish ${publish ? 'always' : 'never'}`,
    'cp release/*.AppImage release/latest-linux.yml /out/',
    // On a Linux host, give the files to whoever owns the release folder.
    '(chown --reference=/out /out/*.AppImage /out/latest-linux.yml || true)',
].join(' && ');

mkdirSync(OUTPUT, { recursive: true });
const args = ['run', '--rm', '-v', `${ROOT}:/src:ro`, '-v', `${OUTPUT}:/out`];
// `-e NAME` with no value passes the host's value through without putting it on the command line.
if (publish) args.push('-e', 'GH_TOKEN');
args.push(IMAGE, 'bash', '-c', STEPS);

const result = spawnSync('docker', args, { stdio: 'inherit' });
if (result.error) {
    console.error(`Could not run docker. Is it installed and running? (${result.error.message})`);
    process.exit(1);
}
if (result.status === 0) console.log(`Linux build written to ${OUTPUT}`);
process.exit(result.status ?? 1);
