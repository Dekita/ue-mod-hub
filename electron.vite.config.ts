import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const shared = resolve(__dirname, 'src/shared');

export default defineConfig({
    main: {
        resolve: { alias: { '@shared': shared, '@main': resolve(__dirname, 'src/main') } },
        build: {
            // zod is bundled; native-ish runtime deps stay external (see package.json dependencies)
            externalizeDeps: { exclude: ['zod'] },
        },
    },
    preload: {
        resolve: { alias: { '@shared': shared } },
        build: {
            // the preload runs sandboxed, so everything except electron must be bundled
            externalizeDeps: false,
            rollupOptions: { output: { format: 'cjs' } },
        },
    },
    renderer: {
        root: resolve(__dirname, 'src/renderer'),
        resolve: { alias: { '@shared': shared, '@': resolve(__dirname, 'src/renderer/src') } },
        plugins: [react(), tailwindcss()],
        build: {
            rollupOptions: { input: resolve(__dirname, 'src/renderer/index.html') },
        },
    },
});
