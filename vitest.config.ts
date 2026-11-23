import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
    resolve: {
        alias: {
            '@shared': resolve(__dirname, 'src/shared'),
            '@main': resolve(__dirname, 'src/main'),
            '@': resolve(__dirname, 'src/renderer/src'),
        },
    },
    test: {
        environment: 'node',
        include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
        testTimeout: 20_000,
    },
});
