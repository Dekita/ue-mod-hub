/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* vitest.config.ts
* 
* Vitest configuration setting up path aliases and test options for the project.
* 
*/
import { defineConfig } from 'vitest/config';
import { allAliases } from './aliases.ts';

export default defineConfig({
    resolve: { alias: allAliases },
    test: {
        environment: 'node',
        include: ['src/**/*.test.ts', 'src/**/*.test.tsx', 'scripts/**/*.test.mjs'],
        testTimeout: 20_000,
    },
});
