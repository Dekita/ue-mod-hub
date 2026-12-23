/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/games/catalog/art-route.ts
* 
* Serves registered game art images for app://game-art URLs without building paths from request text.
* 
* `app://game-art/<gameKey>/<fileName>` responses. Electron-free (plain fetch Request/Response).
* Only images registered by the catalog loader are served; the request text is never joined onto a path.
* 
*/
import { readFile, stat } from 'node:fs/promises';
import { GAME_KEY_PATTERN, MAX_IMAGE_BYTES, isImageFileName } from './schema';
import { GAME_ART_HOST } from '../../base/app-scheme';
import type { ArtFile } from './loader';

export type ArtLookup = (gameKey: string, fileName: string) => ArtFile | null;

const notFound = (): Response => new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain', 'X-Content-Type-Options': 'nosniff' } });

export async function serveGameArt(request: Pick<Request, 'url' | 'method'>, lookup: ArtLookup): Promise<Response> {
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405 });
    let url: URL;
    try {
        url = new URL(request.url);
    } catch {
        return notFound();
    }
    if (url.host !== GAME_ART_HOST) return notFound();
    const parts = url.pathname.split('/');
    if (parts.length !== 3 || parts[0] !== '') return notFound();
    const gameKey = parts[1]!;
    let fileName: string;
    try {
        fileName = decodeURIComponent(parts[2]!);
    } catch {
        return notFound();
    }
    if (!GAME_KEY_PATTERN.test(gameKey) || !isImageFileName(fileName)) return notFound();
    const file = lookup(gameKey, fileName);
    if (!file) return notFound();
    try {
        const info = await stat(file.path);
        if (!info.isFile() || info.size > MAX_IMAGE_BYTES) return notFound();
        const headers = {
            'Content-Type': file.contentType,
            'Content-Length': String(info.size),
            'X-Content-Type-Options': 'nosniff',
            // URLs carry the file's mtime (?v=…), so a changed file gets a new URL after a reload.
            'Cache-Control': 'public, max-age=31536000, immutable',
        };
        if (request.method === 'HEAD') return new Response(null, { status: 200, headers });
        return new Response(new Uint8Array(await readFile(file.path)), { status: 200, headers });
    } catch {
        return notFound();
    }
}
