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

    private stop(key: string, entry: Entry): void {
        this.watcher.unwatch(entry.path, entry.listener);
        this.entries.delete(key);
    }
}
