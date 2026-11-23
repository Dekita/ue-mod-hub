/**
 * Renderer-only dev server (`yarn dev:web`): runs the UI in a normal browser against the mock API
 * in src/renderer/src/lib/mock-api.ts. For UI work and visual checks; the real app uses electron-vite.
 */
import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
    root: resolve(__dirname, 'src/renderer'),
    resolve: { alias: { '@shared': resolve(__dirname, 'src/shared'), '@': resolve(__dirname, 'src/renderer/src') } },
    plugins: [react(), tailwindcss()],
    server: { port: 5199, strictPort: true },
});
