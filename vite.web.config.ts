/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* vite.web.config.ts
* 
* Vite config for the renderer-only dev server that runs the UI in a browser against the mock API.
* 
* Renderer-only dev server (`yarn dev:web`): runs the UI in a normal browser against the mock API
* in src/renderer/src/lib/mock-api.ts. For UI work and visual checks; the real app uses electron-vite.
* 
*/
import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { rendererAliases } from './aliases.ts';
import { contentSecurityPolicy } from './src/shared/csp.ts';

const PORT = 5199;

export default defineConfig({
    root: resolve(import.meta.dirname, 'src/renderer'),
    resolve: { alias: rendererAliases },
    plugins: [react(), tailwindcss()],
    // The policy the app itself sends in development (what Vite's dev client needs and nothing more),
    // so markup or a request the app would block is blocked here too.
    server: { port: PORT, strictPort: true, headers: { 'Content-Security-Policy': contentSecurityPolicy(`http://localhost:${PORT}`) } },
});
