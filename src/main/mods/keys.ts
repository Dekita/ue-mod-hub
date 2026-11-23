/** Mod keys inside one game: `nexus:<modId>` or `local:<slug>` (must match the contract's modKey schema). */
export const MOD_KEY_PATTERN = /^(nexus:\d+|local:[a-z0-9][a-z0-9._-]{0,120})$/;

export function nexusKey(modId: number): string {
    return `nexus:${modId}`;
}

export function localSlug(name: string): string {
    const slug = name
        .normalize('NFKD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, '-')
        .replace(/^[^a-z0-9]+/, '')
        .replace(/-+$/, '')
        .slice(0, 121);
    return slug === '' ? 'mod' : slug;
}

export function localKey(name: string): string {
    return `local:${localSlug(name)}`;
}

export function parseNexusKey(key: string): number | null {
    const match = /^nexus:(\d+)$/.exec(key);
    return match ? Number(match[1]) : null;
}

/** Display name from an archive file name: "Cool_Mod-123-1-0-1719888927.zip" → "Cool Mod". */
export function nameFromFileName(fileName: string, modId?: number): string {
    let stem = fileName.replace(/\.(zip|7z|rar)$/i, '');
    if (modId !== undefined) {
        const marker = stem.indexOf(`-${modId}-`);
        if (marker > 0) stem = stem.slice(0, marker);
    }
    const name = stem.replace(/[_]+/g, ' ').trim();
    return name === '' ? (modId !== undefined ? `Mod ${modId}` : 'Local mod') : name.slice(0, 120);
}
