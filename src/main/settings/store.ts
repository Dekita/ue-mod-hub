/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/settings/store.ts
* 
* Persists settings to disk and notifies listeners of changes, without depending on Electron.
* 
* Settings persistence and change notification. Electron-free.
* 
*/
import { randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { mergeSettingsPatch, settingsPatchSchema } from '@shared/settings';
import { AppError } from '@shared/errors';
import type { Settings, SettingsPatch } from '@shared/types';
import type { Logger, SettingsService } from '../core';
import { isRetryableFsError, writeJsonAtomic, writeJsonAtomicSync } from '../base/atomic-write';
import { migrateLegacySettings } from './migrate';
import type { AppState, SettingsFile, WindowState } from './schema';
import { SETTINGS_FILE_VERSION, defaultSettings, freshAppState, settingsFileVersion, settingsSchema, tolerantAppStateSchema, tolerantSettingsSchema, upgradeSettingsFile, windowStateSchema } from './schema';

export interface SettingsStoreOptions {
    stateDir: string;
    defaultCacheDir: string;
    logger: Logger;
    /** Legacy "[dek.ue.appdata]" content, read only when settings.json does not exist yet. */
    readLegacy?: () => Record<string, unknown> | null;
    /** Called after every change (in addition to onChange listeners), e.g. to emit `settings.changed`. */
    emit?: (settings: Settings) => void;
    isDirectory?: (path: string) => boolean;
}

/** Tries of the first read while settings.json is briefly locked. */
const READ_RETRIES = 8;

export type ChangeListener =(next: Settings, previous: Settings) => void;

export class SettingsStore implements SettingsService {
    readonly filePath: string;
    private settings: Settings;
    private app: AppState;
    private readonly listeners = new Set<ChangeListener>();
    private readonly log: Logger;
    /** Bumped on every change, so a background retry knows whether it wrote the latest state. */
    private revision = 0;
    private retrying: Promise<void> | null = null;
    /**
     * settings.json is there but its content was never taken in: it could not be read, or was
     * damaged and could not be moved aside. Until a copy of it exists it is not written over.
     */
    private unread = false;

    constructor(private readonly options: SettingsStoreOptions) {
        this.log = options.logger;
        this.filePath = join(options.stateDir, 'settings.json');
        const loaded = this.load();
        this.settings = loaded.file.settings;
        this.app = loaded.file.app;
        if (loaded.dirty) this.persistQuietly();
    }

    private defaults(): Settings {
        return defaultSettings(this.options.defaultCacheDir);
    }

    private load(): { file: SettingsFile; dirty: boolean } {
        const defaults = this.defaults();
        const freshApp = (): AppState => freshAppState(randomUUID());

        if (!existsSync(this.filePath)) {
            const legacy = this.readLegacySafe();
            if (legacy) {
                const imported = migrateLegacySettings(legacy, defaults, this.options.isDirectory);
                this.log.info('imported settings from the previous app version');
                return {
                    file: {
                        version: SETTINGS_FILE_VERSION,
                        settings: imported.settings,
                        app: { ...freshAppState(imported.uuid ?? randomUUID()), window: imported.window },
                    },
                    dirty: true,
                };
            }
            return { file: { version: SETTINGS_FILE_VERSION, settings: defaults, app: freshApp() }, dirty: true };
        }

        // A file that cannot be read (held by a virus scanner, no permission) says nothing about what
        // is in it: the defaults load for this session and the file is left alone (see `unread`).
        let text: string;
        try {
            text = this.readText();
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { file: { version: SETTINGS_FILE_VERSION, settings: defaults, app: freshApp() }, dirty: true };
            this.unread = true;
            this.log.error('settings.json could not be read; using defaults for now and leaving the file as it is', error);
            return { file: { version: SETTINGS_FILE_VERSION, settings: defaults, app: freshApp() }, dirty: false };
        }

        // Unparsable JSON and JSON of the wrong shape (e.g. `"settings": 5`) are treated alike:
        // the file is moved aside and the defaults load. Single bad fields fall back one by one.
        let record: Record<string, unknown>;
        let file: SettingsFile;
        let upgraded = false;
        try {
            // Old Notepad and PowerShell save UTF-8 with a byte order mark, which JSON.parse refuses.
            const raw: unknown = JSON.parse(text.replace(/^﻿/, ''));
            if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('not an object');
            record = raw as Record<string, unknown>;
            const version = settingsFileVersion(record);
            if (version > SETTINGS_FILE_VERSION) {
                // Written by a newer version of the app (this one was installed over it): it may hold
                // things this version does not know and would drop on its first save.
                this.keepNewerFile(version);
            } else if (version < SETTINGS_FILE_VERSION) {
                record = upgradeSettingsFile(record, version);
                upgraded = true;
                this.log.info(`settings.json brought from version ${version} to ${SETTINGS_FILE_VERSION}`);
            }
            const settings = tolerantSettingsSchema(defaults).parse(record['settings'] ?? {});
            const app = tolerantAppStateSchema(randomUUID).parse(record['app'] ?? {});
            file = { version: SETTINGS_FILE_VERSION, settings, app };
        } catch (error) {
            const aside = this.setAside('corrupt');
            if (aside) this.log.warn(`settings.json was unreadable, moved to ${aside}; using defaults`, error);
            else {
                // Not written over without a copy: the next save tries to set it aside again.
                this.unread = true;
                this.log.error('settings.json was unreadable and could not be moved aside; using defaults for now and leaving the file as it is', error);
            }
            return { file: { version: SETTINGS_FILE_VERSION, settings: defaults, app: freshApp() }, dirty: aside !== null };
        }

        const dirty = upgraded || JSON.stringify(file) !== JSON.stringify({ version: record['version'], settings: record['settings'], app: record['app'] });
        return { file, dirty };
    }

    /** Reads settings.json, waiting out a briefly locked file (about a second at most; this is start-up, nothing else runs yet). */
    private readText(): string {
        for (let attempt = 0; ; attempt++) {
            try {
                return readFileSync(this.filePath, 'utf8');
            } catch (error) {
                if (attempt >= READ_RETRIES || !isRetryableFsError(error)) throw error;
                const until = Date.now() + 25 * (attempt + 1);
                while (Date.now() < until) {
                    // start-up only: nothing else can run anyway
                }
            }
        }
    }

    /**
     * Gets settings.json out of the way as `settings.json.<label>-<time>`: moved, or copied when it
     * cannot be moved. Returns where it went ('' when the file is gone already), or null when
     * neither worked: the file must then not be written over.
     */
    private setAside(label: string): string | null {
        const aside = `${this.filePath}.${label}-${Date.now()}`;
        try {
            renameSync(this.filePath, aside);
            return aside;
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '';
            try {
                copyFileSync(this.filePath, aside);
                return aside;
            } catch (copyError) {
                this.log.warn(`could not set settings.json aside as ${aside}`, copyError);
                return null;
            }
        }
    }

    /**
     * Copies a settings file of a newer app version to `settings.json.v<version>` before this
     * version reads what it understands of it and saves in its own layout. Going back to the newer
     * version, that copy is what to put back.
     */
    private keepNewerFile(version: number): void {
        const copy = `${this.filePath}.v${version}`;
        try {
            copyFileSync(this.filePath, copy);
            this.log.warn(`settings.json was written by a newer version of the app (file version ${version}, this one reads ${SETTINGS_FILE_VERSION}); kept a copy at ${copy}`);
        } catch (error) {
            this.log.error(`settings.json was written by a newer version of the app (file version ${version}) and could not be copied to ${copy}; what this version does not know in it will be lost`, error);
        }
    }

    private readLegacySafe(): Record<string, unknown> | null {
        try {
            return this.options.readLegacy?.() ?? null;
        } catch (error) {
            this.log.warn('could not read legacy settings', error);
            return null;
        }
    }

    private fileOf(settings: Settings, app: AppState): SettingsFile {
        return { version: SETTINGS_FILE_VERSION, settings, app };
    }

    /**
     * Writes synchronously (callers rely on "saved or thrown"). A briefly locked file (antivirus)
     * is not waited for here: the change is accepted and the write retried in the background.
     * Returns false when the write was handed to that retry.
     */
    private write(settings: Settings, app: AppState, options: { atQuit?: boolean } = {}): boolean {
        this.revision++;
        if (this.unread) {
            // What is on disk was never read: it only goes once a copy of it exists.
            const aside = this.setAside('unread');
            if (aside === null) throw new Error('settings.json could not be read at start-up and cannot be set aside; not writing over it');
            if (aside) this.log.warn(`settings.json could not be read at start-up; kept it as ${aside} before saving`);
            this.unread = false;
        }
        try {
            writeJsonAtomicSync(this.filePath, this.fileOf(settings, app), { indent: 4, retries: options.atQuit ? 5 : 0 });
            return true;
        } catch (error) {
            if (options.atQuit || !isRetryableFsError(error)) throw error;
            this.log.warn('settings.json is locked; retrying the write in the background', error);
            return false;
        }
    }

    /** Background write of the current state, repeated until the latest revision is on disk. */
    private retryWrite(): void {
        if (this.retrying) return;
        this.retrying = (async () => {
            for (let rounds = 0; rounds < 5; rounds++) {
                const revision = this.revision;
                try {
                    await writeJsonAtomic(this.filePath, this.fileOf(this.settings, this.app), { indent: 4 });
                } catch (error) {
                    this.log.error('could not write settings.json', error);
                    return;
                }
                if (revision === this.revision) return;
            }
        })().finally(() => {
            this.retrying = null;
        });
    }

    private persistQuietly(options: { atQuit?: boolean } = {}): void {
        try {
            if (!this.write(this.settings, this.app, options)) this.retryWrite();
        } catch (error) {
            this.log.error('could not write settings.json', error);
        }
    }

    /** Validates, persists, then notifies. Throws INVALID_ARGS / IO; nothing changes on failure. */
    private commit(next: Settings): Settings {
        const parsed = settingsSchema.safeParse(next);
        if (!parsed.success) {
            throw new AppError('INVALID_ARGS', `Invalid settings: ${parsed.error.issues[0]?.message ?? 'invalid'}`);
        }
        const value = parsed.data;
        if (JSON.stringify(value) === JSON.stringify(this.settings)) return this.get();
        let saved: boolean;
        try {
            saved = this.write(value, this.app);
        } catch (error) {
            throw new AppError('IO', 'Could not save settings', { cause: error });
        }
        const previous = this.settings;
        this.settings = value;
        if (!saved) this.retryWrite();
        const snapshot = this.get();
        for (const listener of [...this.listeners]) {
            try {
                listener(structuredClone(snapshot), structuredClone(previous));
            } catch (error) {
                this.log.error('settings listener failed', error);
            }
        }
        try {
            this.options.emit?.(structuredClone(snapshot));
        } catch (error) {
            this.log.error('settings.changed emit failed', error);
        }
        return snapshot;
    }

    get(): Settings {
        return structuredClone(this.settings);
    }

    update(patch: SettingsPatch): Settings {
        const parsed = settingsPatchSchema.safeParse(patch);
        if (!parsed.success) {
            throw new AppError('INVALID_ARGS', `Invalid settings: ${parsed.error.issues[0]?.message ?? 'invalid'}`);
        }
        return this.commit(mergeSettingsPatch(this.settings, parsed.data));
    }

    setCacheDir(dir: string): Settings {
        if (typeof dir !== 'string' || !isAbsolute(dir)) throw new AppError('INVALID_ARGS', 'The cache folder must be an absolute path');
        const target = resolve(dir);
        try {
            mkdirSync(target, { recursive: true });
        } catch (error) {
            throw new AppError('IO', `Could not create the cache folder: ${target}`, { cause: error });
        }
        return this.commit({ ...this.settings, cacheDir: target });
    }

    setActiveGame(gameId: string | null): Settings {
        return this.commit({ ...this.settings, activeGameId: gameId });
    }

    onChange(listener: ChangeListener): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    // ───────────── internal state (not part of Settings) ─────────────

    get uuid(): string {
        return this.app.uuid;
    }

    get windowState(): WindowState | null {
        return this.app.window ? { ...this.app.window } : null;
    }

    setWindowState(state: WindowState): void {
        const parsed = windowStateSchema.safeParse(state);
        if (!parsed.success) return;
        this.app = { ...this.app, window: parsed.data };
        this.persistQuietly();
    }

    get legacySecretsMigrated(): boolean {
        return this.app.legacySecretsMigrated;
    }

    markLegacySecretsMigrated(): void {
        if (this.app.legacySecretsMigrated) return;
        this.app = { ...this.app, legacySecretsMigrated: true };
        this.persistQuietly();
    }

    get legacyKeyRemoved(): boolean {
        return this.app.legacyKeyRemoved;
    }

    markLegacyKeyRemoved(): void {
        if (this.app.legacyKeyRemoved) return;
        this.app = { ...this.app, legacyKeyRemoved: true };
        this.persistQuietly();
    }

    /** Writes the current state; called on quit (and from the crash handler), so it waits out a locked file. */
    flush(): void {
        this.persistQuietly({ atQuit: true });
    }
}
