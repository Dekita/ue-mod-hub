/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/game/modloaders.test.ts
* 
* Tests for mod loader names, summaries, warnings, error text and install targets.
* 
*/
import { describe, expect, it } from 'vitest';
import type { InstallTarget, ModloaderKind, ModloaderStatus } from '@shared/types';
import { installTargetsFor } from '@/components/mods/targets';
import { translate } from '@/i18n';
import type { MessageKey, MessageVars } from '@/i18n';
import { loaderErrorText, loaderName, loaderSummary, loaderWarnings, missingLoaderFor, missingLoaders, neededLoaders, targetLoader } from './modloaders';

const t = (key: MessageKey, vars?: MessageVars) => translate('en', key, vars);
const status = (kind: ModloaderKind, overrides: Partial<ModloaderStatus> = {}): ModloaderStatus => ({
    kind,
    state: 'notInstalled',
    required: false,
    installedVersion: null,
    installedFrom: null,
    external: false,
    needsNexusLink: false,
    nexusUrl: null,
    ...overrides,
});
const text = (parts: ReturnType<typeof loaderSummary>) => parts.map((p) => (typeof p === 'object' && p !== null && 'em' in p ? `*${String(p.em)}*` : String(p))).join(' · ');

describe('loader names', () => {
    it('has a name per kind', () => {
        expect(loaderName(t, 'ue4ss')).toBe('UE4SS Mod Loader');
        expect(loaderName(t, 'dna')).toBe('DNA Mod Loader');
    });
});

describe('loaderSummary', () => {
    it('is empty without loaders', () => {
        expect(loaderSummary({ modloaders: [] }, t)).toEqual([]);
    });

    it('lists installed versions and required missing loaders', () => {
        const both = [status('ue4ss', { state: 'installed', installedVersion: 'v3.1.0-6' }), status('dna', { state: 'installed', installedVersion: '1.2.0' })];
        expect(text(loaderSummary({ modloaders: both }, t))).toBe('UE4SS v3.1.0-6 · DNA 1.2.0');
        expect(text(loaderSummary({ modloaders: [status('ue4ss', { required: true })] }, t))).toBe('*UE4SS needed*');
        expect(text(loaderSummary({ modloaders: [status('ue4ss', { state: 'installed', external: true }), status('dna')] }, t))).toBe('UE4SS installed');
    });

    it('says so when nothing is installed or needed', () => {
        expect(text(loaderSummary({ modloaders: [status('ue4ss')] }, t))).toBe('no UE4SS');
        expect(text(loaderSummary({ modloaders: [status('ue4ss'), status('dna')] }, t))).toBe('no mod loader');
    });
});

describe('per-loader mod warnings', () => {
    const game = { modloaders: [status('ue4ss', { state: 'installed' }), status('dna')] };

    it('maps targets to the loader they need', () => {
        const expected: Partial<Record<InstallTarget, ModloaderKind | null>> = { ue4ssMods: 'ue4ss', logicMods: 'ue4ss', dnaMods: 'dna', dnaPatches: 'dna', pakMods: null, binaries: null };
        for (const [target, kind] of Object.entries(expected)) expect(targetLoader(target as InstallTarget)).toBe(kind);
    });

    it('only flags mods whose loader is supported and missing', () => {
        const missing = missingLoaders(game);
        expect([...missing]).toEqual(['dna']);
        expect(missingLoaderFor({ target: 'dnaPatches' }, missing)).toBe('dna');
        expect(missingLoaderFor({ target: 'ue4ssMods' }, missing)).toBeNull();
        expect(missingLoaderFor({ target: 'pakMods' }, missing)).toBeNull();
        // A game without DNA support never flags DNA mods.
        expect(missingLoaderFor({ target: 'dnaMods' }, missingLoaders({ modloaders: [status('ue4ss')] }))).toBeNull();
    });

    it('warns per missing loader when it is required or a mod needs it', () => {
        const mods = [{ target: 'dnaMods' as const }, { target: 'dnaPatches' as const }, { target: 'ue4ssMods' as const }];
        expect(loaderWarnings(game, mods)).toEqual([{ kind: 'dna', required: false, affected: 2 }]);
        expect(loaderWarnings(game, [])).toEqual([]);
        const required = { modloaders: [status('ue4ss', { required: true }), status('dna')] };
        expect(loaderWarnings(required, [])).toEqual([{ kind: 'ue4ss', required: true, affected: 0 }]);
        expect(neededLoaders(required)).toEqual(['ue4ss']);
    });
});

describe('loaderErrorText', () => {
    it('maps the codes the UI handles', () => {
        expect(loaderErrorText({ code: 'NEXUS_PREMIUM_REQUIRED', message: '' }, t)).toContain('Premium');
        expect(loaderErrorText({ code: 'NEXUS_NO_KEY', message: '' }, t)).toContain('API key');
        expect(loaderErrorText({ code: 'NETWORK', message: '' }, t)).toContain('connection');
        expect(loaderErrorText({ code: 'IO', message: '' }, t)).toContain('Close the game');
        expect(loaderErrorText({ code: 'INTERNAL', message: 'boom' }, t)).toBe('The last install failed: boom');
    });
});

describe('installTargetsFor', () => {
    it('offers the DNA folders only when the game supports DNA', () => {
        expect(installTargetsFor(['ue4ss'])).not.toContain('dnaMods');
        expect(installTargetsFor([])).not.toContain('dnaPatches');
        expect(installTargetsFor(['ue4ss', 'dna'])).toEqual(expect.arrayContaining(['dnaMods', 'dnaPatches', 'ue4ssMods']));
    });
});
