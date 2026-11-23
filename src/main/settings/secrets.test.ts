import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
        first.setServerPassword('abc123', 'hunter2');

        const raw = readFileSync(join(dir, 'secrets.json'), 'utf8');
        expect(raw).not.toContain('my-nexus-api-key');
        expect(raw).not.toContain('hunter2');
        const parsed = JSON.parse(raw) as { nexusKey: string; servers: Record<string, string> };
        expect(Buffer.from(parsed.nexusKey, 'base64').length).toBeGreaterThan(0);

        const second = new SecretsStore(dir, cipher, nullLogger);
        expect(second.getNexusKey()).toBe('my-nexus-api-key');
        expect(second.getServerPassword('abc123')).toBe('hunter2');
        expect(second.getServerPassword('unknown')).toBeNull();

        second.setNexusKey(null);
        second.setServerPassword('abc123', null);
        const third = new SecretsStore(dir, cipher, nullLogger);
        expect(third.getNexusKey()).toBeNull();
        expect(third.getServerPassword('abc123')).toBeNull();
    });

    it('keeps secrets in memory only when encryption is unavailable', () => {
        const warn = vi.fn();
        const logger: Logger = { ...nullLogger, warn, child: () => logger };
        const store = new SecretsStore(dir, fakeCipher(false), logger);
        store.setNexusKey('plain-key-value');
        store.setServerPassword('srv', 'pw');
        expect(store.getNexusKey()).toBe('plain-key-value');
        expect(store.getServerPassword('srv')).toBe('pw');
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

    it('drops entries that fail to decrypt and survives a corrupt file', () => {
        writeFileSync(join(dir, 'secrets.json'), JSON.stringify({ version: 1, nexusKey: Buffer.from('garbage').toString('base64'), servers: { a: 'zz' } }));
        const store = new SecretsStore(dir, fakeCipher(), nullLogger);
        expect(store.getNexusKey()).toBeNull();
        expect(store.getServerPassword('a')).toBeNull();

        writeFileSync(join(dir, 'secrets.json'), '{broken');
        expect(new SecretsStore(dir, fakeCipher(), nullLogger).getNexusKey()).toBeNull();
    });

    it('imports legacy secrets without overwriting existing ones', () => {
        const cipher = fakeCipher();
        const store = new SecretsStore(dir, cipher, nullLogger);
        store.setServerPassword('keep', 'current');
        const done = store.importLegacy({ nexusKey: 'legacy-key-12345', serverPasswords: { keep: 'old', other: 'pw' } });
        expect(done).toBe(true);
        expect(store.getNexusKey()).toBe('legacy-key-12345');
        expect(store.getServerPassword('keep')).toBe('current');
        expect(new SecretsStore(dir, cipher, nullLogger).getServerPassword('other')).toBe('pw');

        store.setNexusKey('newer-key-67890');
        store.importLegacy({ nexusKey: 'legacy-key-12345', serverPasswords: {} });
        expect(store.getNexusKey()).toBe('newer-key-67890');
    });

    it('reports a legacy import as not persisted when encryption is unavailable', () => {
        const store = new SecretsStore(dir, fakeCipher(false), nullLogger);
        expect(store.importLegacy({ nexusKey: 'legacy-key-12345', serverPasswords: {} })).toBe(false);
        expect(store.importLegacy({ nexusKey: null, serverPasswords: {} })).toBe(true);
        expect(existsSync(join(dir, 'secrets.json'))).toBe(false);
    });
});
