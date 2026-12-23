/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/settings/secrets.ts
* 
* Stores the encrypted Nexus API key behind an injectable cipher, falling back to memory when
* encryption is unavailable.
* 
* Encrypted secrets (the Nexus API key). Electron-free: encryption is behind
* `SecretCipher`, which the app backs with Electron safeStorage.
* 
* <stateDir>/secrets.json: { version: 1, nexusKey: base64 | null }
* When encryption is unavailable nothing is written: secrets live in memory for this session only.
* A key that can't be decrypted this session (another OS user, a changed keychain) is kept as it
* is and written back unchanged, so a later save never silently drops it.
* 
*/
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AppError } from '@shared/errors';
import type { Logger, SecretsService } from '../core';
import { writeJsonAtomicSync } from '../base/atomic-write';

export interface SecretCipher {
    /** False when the OS offers no real encryption (then secrets are never written to disk). */
    isAvailable(): boolean;
    encrypt(plain: string): Uint8Array;
    decrypt(cipher: Uint8Array): string;
}

/** Tries of the write while secrets.json is briefly locked (about 0.3 s in all). */
const SAVE_RETRIES = 5;

interface SecretsData {
    nexusKey: string | null;
}

export class SecretsStore implements SecretsService {
    readonly filePath: string;
    private readonly data: SecretsData = { nexusKey: null };
    /** Encrypted value from the file that could not be decrypted, written back as it is. */
    private readonly kept: SecretsData = { nexusKey: null };
    /** Whether secrets.json has been read (it is not while encryption is unavailable). */
    private fileRead = false;
    /** Whether the key in memory is also in secrets.json (encrypted). */
    private stored = false;
    /** Whether secrets.json is known to hold no key at all: read or written this session with its key empty. */
    private emptied = false;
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
        this.readFile();
    }

    /** Reads secrets.json; values already set in memory win over the file's. */
    private readFile(): void {
        this.fileRead = true;
        let raw: unknown;
        try {
            raw = JSON.parse(readFileSync(this.filePath, 'utf8'));
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') this.log.warn('secrets.json is unreadable; ignoring it', error);
            return;
        }
        if (!raw || typeof raw !== 'object') return;
        const nexusKey = (raw as Record<string, unknown>)['nexusKey'];
        this.emptied = nexusKey === null && this.data.nexusKey === null;
        if (nexusKey != null && this.data.nexusKey === null) {
            this.data.nexusKey = this.decode(nexusKey);
            this.stored = this.data.nexusKey !== null;
            if (this.data.nexusKey === null) {
                if (typeof nexusKey === 'string' && nexusKey !== '') this.kept.nexusKey = nexusKey;
                this.log.warn('the saved Nexus key could not be decrypted; it is kept in secrets.json but unusable this session');
            }
        }
    }

    /**
     * Writes secrets.json. Returns whether the current values are now on disk. A briefly locked file
     * (antivirus, indexer) is waited for a moment: whoever changes a key must know whether it took.
     */
    private save(): boolean {
        this.stored = false;
        this.emptied = false;
        if (!this.persistent) {
            if (!this.warnedUnavailable) {
                this.log.warn('secure storage is unavailable; secrets are kept in memory for this session only');
                this.warnedUnavailable = true;
            }
            return false;
        }
        // Encryption became available after start-up: merge the file first so nothing in it is lost.
        if (!this.fileRead) this.readFile();
        const encode = (plain: string): string => Buffer.from(this.cipher.encrypt(plain)).toString('base64');
        try {
            writeJsonAtomicSync(
                this.filePath,
                { version: 1, nexusKey: this.data.nexusKey === null ? this.kept.nexusKey : encode(this.data.nexusKey) },
                { indent: 4, mode: 0o600, retries: SAVE_RETRIES },
            );
        } catch (error) {
            this.log.error('could not write secrets.json', error);
            return false;
        }
        this.stored = this.data.nexusKey !== null;
        this.emptied = this.data.nexusKey === null && this.kept.nexusKey === null;
        return true;
    }

    /** True when secrets.json is known to hold no Nexus key: the user signed out, and that was saved. */
    get nexusKeyRemoved(): boolean {
        return this.emptied;
    }

    /** True when `key` is the current Nexus key and it is in secrets.json, encrypted. */
    hasStoredNexusKey(key?: string): boolean {
        return this.stored && this.data.nexusKey !== null && (key === undefined || key === this.data.nexusKey);
    }

    getNexusKey(): string | null {
        return this.data.nexusKey;
    }

    /**
     * Throws IO when the change could not be written although secrets are kept on disk: nothing is
     * changed then, so the key in use stays the one in secrets.json (a sign-out that left the old
     * key in the file would bring it back on the next start).
     */
    setNexusKey(key: string | null): void {
        const value = key && key.trim().length > 0 ? key.trim() : null;
        if (value === this.data.nexusKey && this.kept.nexusKey === null) return;
        const before = { data: this.data.nexusKey, kept: this.kept.nexusKey, stored: this.stored, emptied: this.emptied };
        this.data.nexusKey = value;
        // An explicit change replaces a key that could not be decrypted.
        this.kept.nexusKey = null;
        // Without encryption nothing is on disk to fall behind: the key lives in memory, as documented above.
        if (this.save() || !this.persistent) return;
        this.data.nexusKey = before.data;
        this.kept.nexusKey = before.kept;
        this.stored = before.stored;
        this.emptied = before.emptied;
        throw new AppError('IO', value === null ? 'Could not remove the Nexus Mods API key from this computer. Try again in a moment.' : 'Could not save the Nexus Mods API key. Try again in a moment.');
    }

    /**
     * Imports legacy secrets without overwriting anything already set. Returns true only when there
     * is nothing left to import: no legacy key, or a key (the imported one, or the one already set)
     * that really is on disk. A write that failed counts as not done, so the import is tried again.
     */
    importLegacy(legacy: { nexusKey: string | null }): boolean {
        if (legacy.nexusKey === null) return true;
        if (this.data.nexusKey === null) {
            this.data.nexusKey = legacy.nexusKey;
            return this.save();
        }
        return this.stored;
    }
}
