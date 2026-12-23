/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/settings/legacy-secrets.test.ts
*
* Tests for moving the previous version's Nexus key into encrypted storage and removing the plaintext copy.
*
*/
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { nullLogger } from '../base/logger';
import { importLegacySecrets } from './legacy-secrets';
import { removeLegacyValue } from './legacy-store';
import type { SecretCipher } from './secrets';
import { SecretsStore } from './secrets';
import { SettingsStore } from './store';

const KEY = 'legacy-nexus-api-key-123';

function fakeCipher(available = true): SecretCipher {
    return {
        isAvailable: () => available,
        encrypt: (plain) => Buffer.from(`ENC:${plain}`, 'utf8').map((b) => b ^ 0x5a),
        decrypt: (data) => {
            const text = Buffer.from(Buffer.from(data).map((b) => b ^ 0x5a)).toString('utf8');
            if (!text.startsWith('ENC:')) throw new Error('bad ciphertext');
            return text.slice(4);
        },
    };
}

let root: string;
let userData: string;
let stateDir: string;
let legacyPath: string;

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'umh-legacy-'));
    userData = join(root, 'UE Mod Hub');
    stateDir = join(userData, 'state');
    mkdirSync(stateDir, { recursive: true });
    legacyPath = join(userData, '[dek.ue.appdata].json');
});
afterEach(() => {
    rmSync(root, { recursive: true, force: true });
});

const writeLegacy = (value: unknown): void => writeFileSync(legacyPath, JSON.stringify(value, null, '\t'));
const readLegacy = (): Record<string, unknown> => JSON.parse(readFileSync(legacyPath, 'utf8')) as Record<string, unknown>;
const openSettings = (): SettingsStore => new SettingsStore({ stateDir, defaultCacheDir: join(root, 'cache'), logger: nullLogger });
const run = (settings: SettingsStore, secrets: SecretsStore): void => importLegacySecrets({ settings, secrets, userData, log: nullLogger });

describe('importLegacySecrets', () => {
    it('stores the key encrypted, then removes only the key from the old file', () => {
        writeLegacy({ locale: 'ja', 'api-keys': { nexus: KEY, other: 'kept' }, games: { active: 'palworld' } });
        const settings = openSettings();
        const secrets = new SecretsStore(stateDir, fakeCipher(), nullLogger);
        run(settings, secrets);

        expect(secrets.getNexusKey()).toBe(KEY);
        expect(new SecretsStore(stateDir, fakeCipher(), nullLogger).getNexusKey()).toBe(KEY);
        expect(readFileSync(legacyPath, 'utf8')).not.toContain(KEY);
        expect(readLegacy()).toEqual({ locale: 'ja', 'api-keys': { other: 'kept' }, games: { active: 'palworld' } });
        expect(readFileSync(legacyPath, 'utf8')).toContain('\n\t"locale"');
        expect(settings.legacySecretsMigrated).toBe(true);
        expect(settings.legacyKeyRemoved).toBe(true);
    });

    it('leaves the old file alone while the key cannot be stored encrypted, and retries on a later launch', () => {
        writeLegacy({ 'api-keys': { nexus: KEY } });
        const settings = openSettings();
        const session = new SecretsStore(stateDir, fakeCipher(false), nullLogger);
        run(settings, session);
        expect(session.getNexusKey()).toBe(KEY);
        expect(settings.legacySecretsMigrated).toBe(false);
        expect(readLegacy()).toEqual({ 'api-keys': { nexus: KEY } });

        run(settings, new SecretsStore(stateDir, fakeCipher(), nullLogger));
        expect(settings.legacySecretsMigrated).toBe(true);
        expect(readFileSync(legacyPath, 'utf8')).not.toContain(KEY);
    });

    it('does not mark the import done when writing secrets.json failed', () => {
        writeLegacy({ 'api-keys': { nexus: KEY } });
        // a folder where the file should go: the encrypted write fails
        mkdirSync(join(stateDir, 'secrets.json'));
        const settings = openSettings();
        const secrets = new SecretsStore(stateDir, fakeCipher(), nullLogger);
        expect(secrets.importLegacy({ nexusKey: KEY })).toBe(false);
        run(settings, secrets);
        expect(settings.legacySecretsMigrated).toBe(false);
        expect(settings.legacyKeyRemoved).toBe(false);
        expect(readLegacy()).toEqual({ 'api-keys': { nexus: KEY } });
    });

    it('cleans up after an import done by an earlier version, when a key is stored encrypted', () => {
        writeLegacy({ 'api-keys': { nexus: KEY }, locale: 'en' });
        const settings = openSettings();
        settings.markLegacySecretsMigrated();
        const secrets = new SecretsStore(stateDir, fakeCipher(), nullLogger);
        secrets.setNexusKey('a-newer-key-456');
        run(settings, secrets);
        expect(readLegacy()).toEqual({ 'api-keys': {}, locale: 'en' });
        expect(secrets.getNexusKey()).toBe('a-newer-key-456');
        expect(settings.legacyKeyRemoved).toBe(true);
    });

    it('keeps the last copy: an earlier import with no key in encrypted storage leaves the old file as it is', () => {
        writeLegacy({ 'api-keys': { nexus: KEY } });
        const settings = openSettings();
        settings.markLegacySecretsMigrated();
        run(settings, new SecretsStore(stateDir, fakeCipher(), nullLogger));
        expect(readLegacy()).toEqual({ 'api-keys': { nexus: KEY } });
        expect(settings.legacyKeyRemoved).toBe(false);
    });

    it('removes the plaintext key on a later launch when the user signed out after the import', () => {
        // the launch that imported the key could not rewrite the old file, and the user signed out since
        writeLegacy({ 'api-keys': { nexus: KEY }, locale: 'en' });
        const settings = openSettings();
        settings.markLegacySecretsMigrated();
        const earlier = new SecretsStore(stateDir, fakeCipher(), nullLogger);
        earlier.setNexusKey(KEY);
        earlier.setNexusKey(null);
        const secrets = new SecretsStore(stateDir, fakeCipher(), nullLogger);
        run(settings, secrets);
        expect(readLegacy()).toEqual({ 'api-keys': {}, locale: 'en' });
        expect(secrets.getNexusKey()).toBeNull();
        expect(settings.legacyKeyRemoved).toBe(true);
    });

    it('keeps the last copy when the stored key cannot be decrypted: that is not a sign-out', () => {
        writeLegacy({ 'api-keys': { nexus: KEY } });
        const settings = openSettings();
        settings.markLegacySecretsMigrated();
        writeFileSync(join(stateDir, 'secrets.json'), JSON.stringify({ version: 1, nexusKey: Buffer.from('not ours').toString('base64') }));
        run(settings, new SecretsStore(stateDir, fakeCipher(), nullLogger));
        expect(readLegacy()).toEqual({ 'api-keys': { nexus: KEY } });
        expect(settings.legacyKeyRemoved).toBe(false);
    });

    it('never touches a key in the still older profile folder: only the first file found was imported from', () => {
        const olderKey = 'older-profile-key-789';
        const olderDir = join(root, 'PalHUB Client');
        const olderPath = join(olderDir, '[dek.ue.appdata].json');
        mkdirSync(olderDir, { recursive: true });
        const olderText = JSON.stringify({ 'api-keys': { nexus: olderKey }, locale: 'fr' }, null, '\t');
        writeFileSync(olderPath, olderText);
        writeLegacy({ 'api-keys': { nexus: KEY } });
        const settings = openSettings();
        const secrets = new SecretsStore(stateDir, fakeCipher(), nullLogger);
        run(settings, secrets);

        expect(secrets.getNexusKey()).toBe(KEY);
        expect(readLegacy()).toEqual({ 'api-keys': {} });
        expect(readFileSync(olderPath, 'utf8')).toBe(olderText);
        // done: later launches do not come back for it
        expect(settings.legacyKeyRemoved).toBe(true);
        run(settings, secrets);
        expect(readFileSync(olderPath, 'utf8')).toBe(olderText);
    });

    it('leaves the older profile key alone when the file that was read holds none', () => {
        const olderDir = join(root, 'PalHUB Client');
        const olderPath = join(olderDir, '[dek.ue.appdata].json');
        mkdirSync(olderDir, { recursive: true });
        writeFileSync(olderPath, JSON.stringify({ 'api-keys': { nexus: KEY } }));
        writeLegacy({ locale: 'en' });
        const settings = openSettings();
        const secrets = new SecretsStore(stateDir, fakeCipher(), nullLogger);
        run(settings, secrets);
        expect(secrets.getNexusKey()).toBeNull();
        expect(JSON.parse(readFileSync(olderPath, 'utf8'))).toEqual({ 'api-keys': { nexus: KEY } });
        expect(settings.legacyKeyRemoved).toBe(true);
    });

    it('removes the same key from the older profile too, once it is the one stored encrypted', () => {
        const olderDir = join(root, 'PalHUB Client');
        const olderPath = join(olderDir, '[dek.ue.appdata].json');
        mkdirSync(olderDir, { recursive: true });
        writeFileSync(olderPath, JSON.stringify({ 'api-keys': { nexus: KEY }, keep: 1 }));
        writeLegacy({ 'api-keys': { nexus: KEY } });
        const settings = openSettings();
        run(settings, new SecretsStore(stateDir, fakeCipher(), nullLogger));
        expect(JSON.parse(readFileSync(olderPath, 'utf8'))).toEqual({ 'api-keys': {}, keep: 1 });
        expect(readLegacy()).toEqual({ 'api-keys': {} });
    });

    it('does not remove a key it skipped because another one was already set', () => {
        writeLegacy({ 'api-keys': { nexus: KEY } });
        const settings = openSettings();
        const secrets = new SecretsStore(stateDir, fakeCipher(), nullLogger);
        secrets.setNexusKey('set-in-the-new-app-456');
        run(settings, secrets);
        expect(secrets.getNexusKey()).toBe('set-in-the-new-app-456');
        expect(readLegacy()).toEqual({ 'api-keys': { nexus: KEY } });
        expect(settings.legacySecretsMigrated).toBe(true);
        expect(settings.legacyKeyRemoved).toBe(true);
        // and not on a later launch either
        run(openSettings(), new SecretsStore(stateDir, fakeCipher(), nullLogger));
        expect(readLegacy()).toEqual({ 'api-keys': { nexus: KEY } });
    });

    it('is done at once when there is no old file', () => {
        const settings = openSettings();
        run(settings, new SecretsStore(stateDir, fakeCipher(), nullLogger));
        expect(settings.legacySecretsMigrated).toBe(true);
        expect(settings.legacyKeyRemoved).toBe(true);
        expect(openSettings().legacyKeyRemoved).toBe(true);
    });
});

describe('removeLegacyValue', () => {
    it('removes a flat dotted key too, and skips files that are not JSON', () => {
        writeLegacy({ 'api-keys.nexus': KEY, keep: 1 });
        expect(removeLegacyValue(userData, '[dek.ue.appdata]', 'api-keys.nexus')).toEqual([legacyPath]);
        expect(readLegacy()).toEqual({ keep: 1 });
        expect(removeLegacyValue(userData, '[dek.ue.appdata]', 'api-keys.nexus')).toEqual([]);
        writeFileSync(legacyPath, '{broken');
        expect(removeLegacyValue(userData, '[dek.ue.appdata]', 'api-keys.nexus')).toEqual([]);
        expect(readFileSync(legacyPath, 'utf8')).toBe('{broken');
    });
});
