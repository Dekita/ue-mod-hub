import { describe, expect, it } from 'vitest';
import { GAME_CATALOG } from './catalog';

describe('GAME_CATALOG', () => {
    it('has unique keys made of id-safe characters', () => {
        const keys = GAME_CATALOG.map((g) => g.key);
        expect(new Set(keys).size).toBe(keys.length);
        for (const key of keys) expect(key).toMatch(/^[a-z0-9][a-z0-9-]*$/);
    });

    it('gives every target a project root and exe, and valid patterns', () => {
        for (const game of GAME_CATALOG) {
            for (const variant of Object.values(game.variants)) {
                const targets = Object.values(variant.platforms);
                expect(targets.length).toBeGreaterThan(0);
                for (const target of targets) {
                    expect(target.projectRoot).toBeTruthy();
                    expect(target.exe).toBeTruthy();
                    expect(target.exe.toLowerCase().endsWith('.exe')).toBe(false);
                    if (target.appId !== null) expect(target.appId).toMatch(/^\d+$/);
                    if (target.pathPattern) expect(() => new RegExp(target.pathPattern!)).not.toThrow();
                    if (target.launchViaStore) expect(target.appId).toBeTruthy();
                }
            }
        }
    });

    it('only uses https for modloader downloads and patches, with patch paths inside the game', () => {
        for (const game of GAME_CATALOG) {
            for (const variant of Object.values(game.variants)) {
                const spec = variant.modloader;
                if (!spec) continue;
                if (spec.channel === 'stable') expect(spec.version).toMatch(/^v\d/);
                if (spec.channel === 'custom') expect(spec.url).toMatch(/^https:\/\//);
                for (const [path, url] of Object.entries(spec.patches)) {
                    expect(url).toMatch(/^https:\/\//);
                    expect(path).not.toMatch(/^[\\/]|^[a-z]:|\.\./i);
                }
                for (const key of Object.keys(spec.settings)) expect(key).toMatch(/^[\w ]+\.[\w ]+$/);
            }
        }
    });

    it('never launches a server variant through the store', () => {
        for (const game of GAME_CATALOG) {
            for (const target of Object.values(game.variants.server?.platforms ?? {})) expect(target.launchViaStore).toBeFalsy();
        }
    });
});
