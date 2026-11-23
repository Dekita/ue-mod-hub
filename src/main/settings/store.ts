/**
 * Settings persistence and change notification. Electron-free.
 */
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { settingsPatchSchema } from '@shared/contract';
import { AppError } from '@shared/errors';
import type { Settings, SettingsPatch } from '@shared/types';
import type { Logger, SettingsService } from '../core';
import { writeJsonAtomic } from './atomic';
import { migrateLegacySettings } from './migrate';
import type { AppState, SettingsFile, WindowState } from './schema';
import { SETTINGS_FILE_VERSION, defaultSettings, settingsSchema, tolerantAppStateSchema, tolerantSettingsSchema, windowStateSchema } from './schema';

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

export type ChangeListener = (next: Settings, previous: Settings) => void;

export class SettingsStore implements SettingsService {
    readonly filePath: string;
    private settings: Settings;
    private app: AppState;
    private readonly listeners = new Set<ChangeListener>();
    private readonly log: Logger;
    /** True when this launch imported the legacy settings. */
    readonly migratedFromLegacy: boolean;

    constructor(private readonly options: SettingsStoreOptions) {
        this.log = options.logger;
        this.filePath = join(options.stateDir, 'settings.json');
        const loaded = this.load();
        this.settings = loaded.file.settings;
        this.app = loaded.file.app;
        this.migratedFromLegacy = loaded.migrated;
        if (loaded.dirty) this.persistQuietly();
    }

    private defaults(): Settings {
        return defaultSettings(this.options.defaultCacheDir);
    }

    private load(): { file: SettingsFile; dirty: boolean; migrated: boolean } {
        const defaults = this.defaults();
        const freshApp = (): AppState => ({ uuid: randomUUID(), window: null, legacySecretsMigrated: false });

        if (!existsSync(this.filePath)) {
            const legacy = this.readLegacySafe();
            if (legacy) {
                const imported = migrateLegacySettings(legacy, defaults, this.options.isDirectory);
                this.log.info('imported settings from the previous app version');
                return {
                    file: {
                        version: SETTINGS_FILE_VERSION,
                        settings: imported.settings,
                        app: { uuid: imported.uuid ?? randomUUID(), window: imported.window, legacySecretsMigrated: false },
                    },
                    dirty: true,
                    migrated: true,
                };
            }
            return { file: { version: SETTINGS_FILE_VERSION, settings: defaults, app: freshApp() }, dirty: true, migrated: false };
        }

        let raw: unknown;
        try {
            raw = JSON.parse(readFileSync(this.filePath, 'utf8'));
            if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('not an object');
        } catch (error) {
            const aside = `${this.filePath}.corrupt-${Date.now()}`;
            try {
                renameSync(this.filePath, aside);
                this.log.warn(`settings.json was unreadable, moved to ${aside}; using defaults`, error);
            } catch (renameError) {
                this.log.error('settings.json was unreadable and could not be moved aside', renameError);
            }
            return { file: { version: SETTINGS_FILE_VERSION, settings: defaults, app: freshApp() }, dirty: true, migrated: false };
        }

        const record = raw as Record<string, unknown>;
        const settings = tolerantSettingsSchema(defaults).parse(record['settings'] ?? {});
        const app = tolerantAppStateSchema(randomUUID).parse(record['app'] ?? {});
        const file: SettingsFile = { version: SETTINGS_FILE_VERSION, settings, app };
        const dirty = JSON.stringify(file) !== JSON.stringify({ version: record['version'], settings: record['settings'], app: record['app'] });
        return { file, dirty, migrated: false };
    }

    private readLegacySafe(): Record<string, unknown> | null {
        try {
            return this.options.readLegacy?.() ?? null;
        } catch (error) {
            this.log.warn('could not read legacy settings', error);
            return null;
        }
    }

    private write(settings: Settings, app: AppState): void {
        const file: SettingsFile = { version: SETTINGS_FILE_VERSION, settings, app };
        writeJsonAtomic(this.filePath, file);
    }

    private persistQuietly(): void {
        try {
            this.write(this.settings, this.app);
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
        try {
            this.write(value, this.app);
        } catch (error) {
            throw new AppError('IO', 'Could not save settings', { cause: error });
        }
        const previous = this.settings;
        this.settings = value;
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
        const p = parsed.data;
        const current = this.settings;
        const next: Settings = {
            ...current,
            locale: p.locale ?? current.locale,
            appearance: { ...current.appearance, ...p.appearance },
            startup: { ...current.startup, ...p.startup },
            integrations: { ...current.integrations, ...p.integrations },
            updates: { ...current.updates, ...p.updates },
            devtools: p.devtools ?? current.devtools,
            onboarded: p.onboarded ?? current.onboarded,
        };
        return this.commit(next);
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

    /** Writes the current state; called on quit. */
    flush(): void {
        this.persistQuietly();
    }
}
