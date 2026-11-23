import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * Read-only access to the JSON stores written by the previous (pre-rewrite) app, used for one-time
 * migration. The old app kept electron-store files directly in userData:
 *   "[dek.ue.appdata].json"      settings, api key, managed games
 *   "[dek.ue.server.pass].json"  saved server passwords keyed by server address
 * Very old installs used a "PalHUB Client" profile folder next to the current one.
 * Nothing here ever writes or deletes; the old files are left in place as the backup.
 */
export type LegacyStoreName = '[dek.ue.appdata]' | '[dek.ue.server.pass]';

export function legacyStoreCandidates(userDataDir: string, name: LegacyStoreName): string[] {
    const file = `${name}.json`;
    const parent = dirname(userDataDir);
    const isDev = userDataDir.endsWith(' (dev)');
    const oldProfile = join(parent, isDev ? 'PalHUB Client (dev)' : 'PalHUB Client');
    return [join(userDataDir, file), join(oldProfile, file)];
}

/** Parsed content of the first legacy store that exists and is valid JSON, else null. */
export function readLegacyStore(userDataDir: string, name: LegacyStoreName): Record<string, unknown> | null {
    for (const candidate of legacyStoreCandidates(userDataDir, name)) {
        if (!existsSync(candidate)) continue;
        try {
            const parsed: unknown = JSON.parse(readFileSync(candidate, 'utf8'));
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
        } catch {
            // unreadable legacy file: try the next candidate
        }
    }
    return null;
}
