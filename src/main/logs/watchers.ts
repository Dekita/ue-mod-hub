/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/logs/watchers.ts
* 
* Watches log files for changes using polling so missing files and network drives work.
* 
*/
import { unwatchFile, watchFile } from 'node:fs';
import type { Stats } from 'node:fs';

export interface FileWatcher {
    watch(path: string, listener: () => void): void;
    unwatch(path: string, listener: () => void): void;
}

const fsListeners = new Map<() => void, (curr: Stats, prev: Stats) => void>();

/** fs.watchFile polling: works for files that do not exist yet and on network drives. */
export const pollingWatcher: FileWatcher = {
    watch(path, listener) {
        const wrapped = (curr: Stats, prev: Stats): void => {
            if (curr.mtimeMs !== prev.mtimeMs || curr.size !== prev.size) listener();
        };
        fsListeners.set(listener, wrapped);
        watchFile(path, { interval: 1000, persistent: false }, wrapped);
    },
    unwatch(path, listener) {
        const wrapped = fsListeners.get(listener);
        if (!wrapped) return;
        fsListeners.delete(listener);
        unwatchFile(path, wrapped);
    },
};

interface Entry {
    path: string;
    /** sender id → number of watch calls */
    refs: Map<number, number>;
    listener: () => void;
}

/**
 * Ref-counted log watchers keyed by source+game. Each key has one poller however many windows
 * (or repeated watch calls from one window) want it.
 */
export class LogWatchers {
    private readonly entries = new Map<string, Entry>();

    constructor(private readonly watcher: FileWatcher) {}

    watch(key: string, path: string, senderId: number, onChange: () => void): void {
        let entry = this.entries.get(key);
        if (entry && entry.path !== path) {
            // The game's log location changed (e.g. UE4SS layout changed): move the poller.
            this.watcher.unwatch(entry.path, entry.listener);
            this.watcher.watch(path, entry.listener);
            entry.path = path;
        }
        if (!entry) {
            entry = { path, refs: new Map(), listener: onChange };
            this.entries.set(key, entry);
            this.watcher.watch(path, onChange);
        }
        entry.refs.set(senderId, (entry.refs.get(senderId) ?? 0) + 1);
    }

    unwatch(key: string, senderId: number): void {
        const entry = this.entries.get(key);
        const count = entry?.refs.get(senderId);
        if (!entry || count === undefined) return;
        if (count > 1) entry.refs.set(senderId, count - 1);
        else entry.refs.delete(senderId);
        if (entry.refs.size === 0) this.stop(key, entry);
    }

    /** Drops every watch a closed window held. */
    releaseSender(senderId: number): void {
        for (const [key, entry] of [...this.entries]) {
            if (!entry.refs.delete(senderId)) continue;
            if (entry.refs.size === 0) this.stop(key, entry);
        }
    }

    activeKeys(): string[] {
        return [...this.entries.keys()];
    }

    isWatching(key: string, senderId: number): boolean {
        return this.entries.get(key)?.refs.has(senderId) ?? false;
    }

    private stop(key: string, entry: Entry): void {
        this.watcher.unwatch(entry.path, entry.listener);
        this.entries.delete(key);
    }
}

/**
 * The watch requests of each window, by the arguments as sent. A watch without a game id follows
 * the game that was active then; its unwatch (also sent without a game id) must release that
 * watch, whichever game is active by the time it arrives.
 */
export class LogSubscriptions {
    /** "<sender>|<source>|<game id as sent>" → the watcher key that request resolved to. */
    private readonly resolved = new Map<string, string>();

    constructor(private readonly watchers: LogWatchers) {}

    private static request(senderId: number, source: string, gameId: string | undefined): string {
        return `${senderId}|${source}|${gameId ?? ''}`;
    }

    /** `key`/`path` are what the request resolved to (see `watchKey`). */
    watch(senderId: number, source: string, gameId: string | undefined, key: string, path: string, onChange: () => void): void {
        const request = LogSubscriptions.request(senderId, source, gameId);
        const previous = this.resolved.get(request);
        // The same request now resolves to another game (the active one changed): drop the old watch.
        if (previous !== undefined && previous !== key) this.watchers.unwatch(previous, senderId);
        this.resolved.set(request, key);
        this.watchers.watch(key, path, senderId, onChange);
    }

    /**
     * Releases one watch of the request. The recorded key stays until this sender's last watch of
     * it is gone, so two watches followed by two unwatches release both.
     */
    unwatch(senderId: number, source: string, gameId: string | undefined): void {
        const request = LogSubscriptions.request(senderId, source, gameId);
        // Without a record, the key is built from the arguments (no game is resolved, so unwatching a game that has since become invalid still works).
        const key = this.resolved.get(request) ?? `${source}:${source === 'app' ? '' : (gameId ?? '')}`;
        this.watchers.unwatch(key, senderId);
        if (!this.watchers.isWatching(key, senderId)) this.resolved.delete(request);
    }

    /** Drops every watch a closed window held. */
    releaseSender(senderId: number): void {
        this.watchers.releaseSender(senderId);
        for (const request of [...this.resolved.keys()]) if (request.startsWith(`${senderId}|`)) this.resolved.delete(request);
    }
}
