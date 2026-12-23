/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* electron.vite.config.ts
* 
* Build configuration for the main, preload and renderer bundles using electron-vite.
* 
*/
import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { mainAliases, preloadAliases, rendererAliases } from './aliases.ts';

const root = import.meta.dirname;

export default defineConfig({
    main: {
        resolve: { alias: mainAliases },
        build: {
            outDir: 'build/main',
            // zod is bundled; native-ish runtime deps stay external (see package.json dependencies)
            externalizeDeps: { exclude: ['zod'] },
            // Kept CommonJS (package.json is "type": "module", so the file is index.cjs, which the
            // `main` field points at). An ES module main would change load order and CJS interop.
            rolldownOptions: { output: { format: 'cjs' } },
        },
    },
    preload: {
        resolve: { alias: preloadAliases },
        build: {
            outDir: 'build/preload',
            // the preload runs sandboxed, so everything except electron must be bundled
            externalizeDeps: false,
            // Sandboxed preloads cannot be ES modules. Electron runs the file as a plain script, so
            // the .js name is fine under "type": "module" (src/main/index.ts loads preload/index.js).
            rolldownOptions: { output: { format: 'cjs', entryFileNames: '[name].js' } },
        },
    },
    renderer: {
        root: resolve(root, 'src/renderer'),
        resolve: { alias: rendererAliases },
        // Absolute asset paths: pages have real paths (/mods/installed), so ./assets would resolve under them.
        // electron-vite forces './' for production builds, so a plugin that runs after it puts '/' back.
        plugins: [react(), tailwindcss(), { name: 'umh:absolute-base', enforce: 'post', config: () => ({ base: '/' }) }],
        // Pinned so tooling (.claude/launch.json) can find the dev server; fails instead of moving.
        server: { port: 5173, strictPort: true },
        build: {
            outDir: 'build/renderer',
            // electron-vite leaves the renderer unminified by default.
            minify: true,
            rolldownOptions: { input: resolve(root, 'src/renderer/index.html') },
        },
    },
});
