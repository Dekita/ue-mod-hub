/**
 * Persistent, bounded (LRU) JSON cache for Nexus API responses.
 * Values are validated API responses; callers re-validate on read, so a damaged file only costs a refetch.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { z } from 'zod';
import type { Logger } from '../core';
import { nullLogger } from '../base/logger';

export type CacheKind = 'mod' | 'files' | 'feed' | 'tracked';

export interface CacheEntry {
    storedAt: number;
    value: unknown;
}

export interface NexusCacheOptions {
    file: string;
    maxEntries?: number;
    writeDelayMs?: number;
    now?: () => number;
    logger?: Logger;
}

const fileSchema = z.object({
    version: z.literal(1),
    entries: z.array(z.tuple([z.string(), z.object({ storedAt: z.number(), value: z.unknown() })])),
});

export function cacheKey(gameSlug: string, kind: CacheKind, id: string): string {
    return `${gameSlug}|${kind}|${id}`;
}

export class NexusCache {
    private entries: Map<string, CacheEntry> | null = null;
    private timer: NodeJS.Timeout | null = null;
    private writing: Promise<void> = Promise.resolve();
    private readonly maxEntries: number;
    private readonly writeDelayMs: number;
    private readonly now: () => number;
    private readonly logger: Logger;

    constructor(private readonly options: NexusCacheOptions) {
        this.maxEntries = options.maxEntries ?? 1500;
        this.writeDelayMs = options.writeDelayMs ?? 2000;
        this.now = options.now ?? Date.now;
        this.logger = options.logger ?? nullLogger;
    }

    private load(): Map<string, CacheEntry> {
        if (this.entries) return this.entries;
        this.entries = new Map();
        try {
            const parsed = fileSchema.safeParse(JSON.parse(readFileSync(this.options.file, 'utf8')));
            if (parsed.success) {
                for (const [key, entry] of parsed.data.entries.slice(-this.maxEntries)) this.entries.set(key, entry);
            } else {
                this.logger.warn('nexus cache file is malformed; starting empty');
            }
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') this.logger.warn('could not read nexus cache', error);
        }
        return this.entries;
    }

    get size(): number {
        return this.load().size;
    }

    get(key: string): CacheEntry | null {
        const entries = this.load();
        const entry = entries.get(key);
        if (!entry) return null;
        entries.delete(key);
        entries.set(key, entry);
        return entry;
    }

    set(key: string, value: unknown): void {
        const entries = this.load();
        entries.delete(key);
        entries.set(key, { storedAt: this.now(), value });
        while (entries.size > this.maxEntries) {
            const oldest = entries.keys().next().value;
            if (oldest === undefined) break;
            entries.delete(oldest);
        }
        this.scheduleWrite();
    }

    deleteWhere(predicate: (key: string) => boolean): void {
        const entries = this.load();
        let changed = false;
        for (const key of [...entries.keys()]) {
            if (predicate(key)) {
                entries.delete(key);
                changed = true;
            }
        }
        if (changed) this.scheduleWrite();
    }

    private serialize(): string {
        return JSON.stringify({ version: 1, entries: [...this.load().entries()] });
    }

    private scheduleWrite(): void {
        if (this.timer) return;
        this.timer = setTimeout(() => {
            this.timer = null;
            void this.flush();
        }, this.writeDelayMs);
        this.timer.unref();
    }

    /** Writes now (atomically: temp file + rename). Writes are serialised. */
    flush(): Promise<void> {
        if (this.timer) {
            clearTimeout(this.timer);
            this.timer = null;
        }
        if (!this.entries) return this.writing;
        const data = this.serialize();
        const file = this.options.file;
        const tmp = `${file}.tmp`;
        this.writing = this.writing
            .then(async () => {
                await mkdir(dirname(file), { recursive: true });
                await writeFile(tmp, data, 'utf8');
                await rename(tmp, file);
            })
            .catch((error: unknown) => this.logger.warn('could not write nexus cache', error));
        return this.writing;
    }

    /** For app shutdown, where async work may not complete. */
    flushSync(): void {
        if (!this.timer || !this.entries) return;
        clearTimeout(this.timer);
        this.timer = null;
        try {
            mkdirSync(dirname(this.options.file), { recursive: true });
            writeFileSync(`${this.options.file}.tmp`, this.serialize(), 'utf8');
            renameSync(`${this.options.file}.tmp`, this.options.file);
        } catch (error) {
            this.logger.warn('could not write nexus cache', error);
        }
    }
}
