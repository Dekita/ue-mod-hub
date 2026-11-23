/**
 * Encrypted secrets (Nexus API key, saved server passwords). Electron-free: encryption is behind
 * `SecretCipher`, which the app backs with Electron safeStorage.
 *
 * <stateDir>/secrets.json: { version: 1, nexusKey: base64 | null, servers: { [serverId]: base64 } }
 * When encryption is unavailable nothing is written: secrets live in memory for this session only.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Logger, SecretsService } from '../core';
import { writeJsonAtomic } from './atomic';

export interface SecretCipher {
    /** False when the OS offers no real encryption (then secrets are never written to disk). */
    isAvailable(): boolean;
    encrypt(plain: string): Uint8Array;
    decrypt(cipher: Uint8Array): string;
}

interface SecretsData {
    nexusKey: string | null;
    servers: Map<string, string>;
}

const SERVER_ID = /^[\w.:-]{1,200}$/;

export class SecretsStore implements SecretsService {
    readonly filePath: string;
    private readonly data: SecretsData = { nexusKey: null, servers: new Map() };
    private warnedUnavailable = false;

    constructor(
        stateDir: string,
        private readonly cipher: SecretCipher,
        private readonly log: Logger,
    ) {
        this.filePath = join(stateDir, 'secrets.json');
        this.load();
    }

    /** Whether secrets survive a restart. */
    get persistent(): boolean {
        try {
            return this.cipher.isAvailable();
        } catch {
            return false;
        }
    }

    private decode(value: unknown): string | null {
        if (typeof value !== 'string' || value.length === 0) return null;
        try {
            return this.cipher.decrypt(Buffer.from(value, 'base64'));
        } catch {
            return null;
        }
    }

    private load(): void {
        if (!existsSync(this.filePath)) return;
        if (!this.persistent) {
            this.log.warn('secure storage is unavailable; saved secrets cannot be read this session');
            this.warnedUnavailable = true;
            return;
        }
        let raw: unknown;
        try {
            raw = JSON.parse(readFileSync(this.filePath, 'utf8'));
        } catch (error) {
            this.log.warn('secrets.json is unreadable; ignoring it', error);
            return;
        }
        if (!raw || typeof raw !== 'object') return;
        const record = raw as Record<string, unknown>;
        let failures = 0;
        if (record['nexusKey'] != null) {
            this.data.nexusKey = this.decode(record['nexusKey']);
            if (this.data.nexusKey === null) failures++;
        }
        const servers = record['servers'];
        if (servers && typeof servers === 'object' && !Array.isArray(servers)) {
            for (const [id, value] of Object.entries(servers as Record<string, unknown>)) {
                const plain = this.decode(value);
                if (plain !== null && SERVER_ID.test(id)) this.data.servers.set(id, plain);
                else failures++;
            }
        }
        if (failures > 0) this.log.warn(`${failures} saved secret(s) could not be decrypted and were dropped`);
    }

    private save(): void {
        if (!this.persistent) {
            if (!this.warnedUnavailable) {
                this.log.warn('secure storage is unavailable; secrets are kept in memory for this session only');
                this.warnedUnavailable = true;
            }
            return;
        }
        const encode = (plain: string): string => Buffer.from(this.cipher.encrypt(plain)).toString('base64');
        const servers: Record<string, string> = {};
        for (const [id, password] of this.data.servers) servers[id] = encode(password);
        try {
            writeJsonAtomic(this.filePath, {
                version: 1,
                nexusKey: this.data.nexusKey === null ? null : encode(this.data.nexusKey),
                servers,
            });
        } catch (error) {
            this.log.error('could not write secrets.json', error);
        }
    }

    getNexusKey(): string | null {
        return this.data.nexusKey;
    }

    setNexusKey(key: string | null): void {
        const value = key && key.trim().length > 0 ? key.trim() : null;
        if (value === this.data.nexusKey) return;
        this.data.nexusKey = value;
        this.save();
    }

    getServerPassword(serverId: string): string | null {
        return this.data.servers.get(serverId) ?? null;
    }

    setServerPassword(serverId: string, password: string | null): void {
        if (!SERVER_ID.test(serverId)) return;
        if (password === null || password.length === 0) {
            if (!this.data.servers.delete(serverId)) return;
        } else {
            if (this.data.servers.get(serverId) === password) return;
            this.data.servers.set(serverId, password);
        }
        this.save();
    }

    /** Imports legacy secrets without overwriting anything already set. Returns true when they are now on disk. */
    importLegacy(legacy: { nexusKey: string | null; serverPasswords: Record<string, string> }): boolean {
        let changed = false;
        if (legacy.nexusKey && this.data.nexusKey === null) {
            this.data.nexusKey = legacy.nexusKey;
            changed = true;
        }
        for (const [id, password] of Object.entries(legacy.serverPasswords)) {
            if (!SERVER_ID.test(id) || this.data.servers.has(id)) continue;
            this.data.servers.set(id, password);
            changed = true;
        }
        if (changed) this.save();
        const hadAny = legacy.nexusKey !== null || Object.keys(legacy.serverPasswords).length > 0;
        return !hadAny || this.persistent;
    }
}
