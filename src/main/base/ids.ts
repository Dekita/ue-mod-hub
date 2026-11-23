import { createHash } from 'node:crypto';

/** Stable opaque id for a listed server, derived from its address (legacy `palhubServerURL`). */
export function serverIdFromAddress(address: string): string {
    return createHash('sha256').update(address.trim().toLowerCase()).digest('hex').slice(0, 24);
}

/** `${gameKey}.${platform}.${variant}` — the id format the previous app stored in `games.active`. */
export function managedGameId(gameKey: string, platform: string, variant: string): string {
    return `${gameKey}.${platform}.${variant}`;
}
