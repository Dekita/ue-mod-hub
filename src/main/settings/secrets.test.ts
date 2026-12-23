/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/settings/secrets.test.ts
* 
* Tests for the encrypted secrets store using a reversible fake cipher.
* 
*/
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Logger } from '../core';
import { nullLogger } from '../base/logger';
import type { SecretCipher } from './secrets';
import { SecretsStore } from './secrets';

/** Reversible fake "encryption" (XOR + marker) so plaintext never appears in the file. */
function fakeCipher(available = true): SecretCipher & { available: boolean } {
    const cipher = {
        available,
        isAvailable: () => cipher.available,
        encrypt: (plain: string) => {
            const bytes = Buffer.from(`ENC:${plain}`, 'utf8');
            return bytes.map((b) => b ^ 0x5a);
        },
        decrypt: (data: Uint8Array) => {
            const text = Buffer.from(Buffer.from(data).map((b) => b ^ 0x5a)).toString('utf8');
            if (!text.startsWith('ENC:')) throw new Error('bad ciphertext');
            return text.slice(4);
        },
    };
    return cipher;
}

let dir: string;
beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'umh-secrets-'));
});
afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
});

describe('SecretsStore', () => {
    it('round-trips encrypted secrets through secrets.json', () => {
        const cipher = fakeCipher();
        const first = new SecretsStore(dir, cipher, nullLogger);
        first.setNexusKey('my-nexus-api-key');

        const raw = readFileSync(join(dir, 'secrets.json'), 'utf8');
        expect(raw).not.toContain('my-nexus-api-key');
        const parsed = JSON.parse(raw) as { nexusKey: string };
        expect(Buffer.from(parsed.nexusKey, 'base64').length).toBeGreaterThan(0);

        const second = new SecretsStore(dir, cipher, nullLogger);
        expect(second.getNexusKey()).toBe('my-nexus-api-key');

        second.setNexusKey(null);
        const third = new SecretsStore(dir, cipher, nullLogger);
        expect(third.getNexusKey()).toBeNull();
    });

    it('keeps secrets in memory only when encryption is unavailable', () => {
        const warn = vi.fn();
        const logger: Logger = { ...nullLogger, warn, child: () => logger };
        const store = new SecretsStore(dir, fakeCipher(false), logger);
        store.setNexusKey('plain-key-value');
        expect(store.getNexusKey()).toBe('plain-key-value');
        expect(existsSync(join(dir, 'secrets.json'))).toBe(false);
        expect(warn).toHaveBeenCalled();
    });

    it('does not touch an existing file it cannot decrypt this session', () => {
        const writer = new SecretsStore(dir, fakeCipher(), nullLogger);
        writer.setNexusKey('persisted-key');
        const before = readFileSync(join(dir, 'secrets.json'), 'utf8');

        const reader = new SecretsStore(dir, fakeCipher(false), nullLogger);
        expect(reader.getNexusKey()).toBeNull();
        reader.setNexusKey('session-only');
        expect(readFileSync(join(dir, 'secrets.json'), 'utf8')).toBe(before);
    });

    it('keeps a key that fails to decrypt until it is changed, and survives a corrupt file', () => {
        const garbage = Buffer.from('garbage').toString('base64');
        writeFileSync(join(dir, 'secrets.json'), JSON.stringify({ version: 1, nexusKey: garbage }));
        const store = new SecretsStore(dir, fakeCipher(), nullLogger);
        expect(store.getNexusKey()).toBeNull();
        expect(readFileSync(join(dir, 'secrets.json'), 'utf8')).toContain(garbage);
        // An explicit change replaces the unreadable value.
        store.setNexusKey(null);
        expect(JSON.parse(readFileSync(join(dir, 'secrets.json'), 'utf8')).nexusKey).toBeNull();

        writeFileSync(join(dir, 'secrets.json'), '{broken');
        expect(new SecretsStore(dir, fakeCipher(), nullLogger).getNexusKey()).toBeNull();
    });

    it('merges the file when encryption becomes available after start-up', () => {
        new SecretsStore(dir, fakeCipher(), nullLogger).setNexusKey('old-key-value');
        const cipher = fakeCipher(false);
        const store = new SecretsStore(dir, cipher, nullLogger);
        cipher.available = true;
        expect(store.getNexusKey()).toBeNull();
        store.setNexusKey('new-key-value');
        expect(new SecretsStore(dir, fakeCipher(), nullLogger).getNexusKey()).toBe('new-key-value');
    });

    it('imports legacy secrets without overwriting existing ones', () => {
        const cipher = fakeCipher();
        const store = new SecretsStore(dir, cipher, nullLogger);
        expect(store.importLegacy({ nexusKey: 'legacy-key-12345' })).toBe(true);
        expect(store.getNexusKey()).toBe('legacy-key-12345');
        expect(new SecretsStore(dir, cipher, nullLogger).getNexusKey()).toBe('legacy-key-12345');

        store.setNexusKey('newer-key-67890');
        store.importLegacy({ nexusKey: 'legacy-key-12345' });
        expect(store.getNexusKey()).toBe('newer-key-67890');
    });

    it('reports a legacy import as not done when the encrypted write failed', () => {
        // a folder where the file should go: the write fails
        mkdirSync(join(dir, 'secrets.json'));
        const store = new SecretsStore(dir, fakeCipher(), nullLogger);
        expect(store.importLegacy({ nexusKey: 'legacy-key-12345' })).toBe(false);
        expect(store.getNexusKey()).toBe('legacy-key-12345');
        expect(store.hasStoredNexusKey()).toBe(false);
        rmSync(join(dir, 'secrets.json'), { recursive: true });
        store.setNexusKey('legacy-key-67890');
        expect(store.hasStoredNexusKey('legacy-key-67890')).toBe(true);
        expect(store.importLegacy({ nexusKey: 'legacy-key-12345' })).toBe(true);
    });

    it('refuses a sign-out or a new key that could not be written, and keeps the key that is on disk', () => {
        const store = new SecretsStore(dir, fakeCipher(), nullLogger);
        store.setNexusKey('key-on-disk-12345');
        const saved = readFileSync(join(dir, 'secrets.json'), 'utf8');
        // a folder where the file should go: the write fails
        rmSync(join(dir, 'secrets.json'));
        mkdirSync(join(dir, 'secrets.json'));
        expect(() => store.setNexusKey(null)).toThrow(/Could not remove the Nexus Mods API key/);
        expect(store.getNexusKey()).toBe('key-on-disk-12345');
        expect(store.nexusKeyRemoved).toBe(false);
        expect(() => store.setNexusKey('another-key-67890')).toThrow(/Could not save the Nexus Mods API key/);
        expect(store.getNexusKey()).toBe('key-on-disk-12345');
        // the file is free again: the same calls go through
        rmSync(join(dir, 'secrets.json'), { recursive: true });
        writeFileSync(join(dir, 'secrets.json'), saved);
        store.setNexusKey(null);
        expect(store.getNexusKey()).toBeNull();
        expect(store.nexusKeyRemoved).toBe(true);
        expect(new SecretsStore(dir, fakeCipher(), nullLogger).nexusKeyRemoved).toBe(true);
    });

    it('still takes a key for the session when encryption is unavailable', () => {
        const store = new SecretsStore(dir, fakeCipher(false), nullLogger);
        expect(() => store.setNexusKey('session-only-key')).not.toThrow();
        expect(store.getNexusKey()).toBe('session-only-key');
        expect(store.nexusKeyRemoved).toBe(false);
    });

    it('reports a legacy import as not persisted when encryption is unavailable', () => {
        const store = new SecretsStore(dir, fakeCipher(false), nullLogger);
        expect(store.importLegacy({ nexusKey: 'legacy-key-12345' })).toBe(false);
        expect(store.importLegacy({ nexusKey: null })).toBe(true);
        expect(existsSync(join(dir, 'secrets.json'))).toBe(false);
    });
});
