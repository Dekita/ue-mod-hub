/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/base/app-scheme.ts
* 
* Routes app:// protocol requests to per-host handlers without depending on Electron.
* 
* Host routing for the app:// scheme. Electron-free so it can be unit-tested.
* 
*/

export type AppRequestHandler = (request: Request) => Promise<Response>;

/** Host that serves game art from the game-config folders. */
export const GAME_ART_HOST = 'game-art';

/** Routes app:// requests by host. Unknown hosts, a missing handler or a handler error give 404. */
export function appSchemeRouter(hosts: Partial<Record<string, AppRequestHandler>>): AppRequestHandler {
    return async (request) => {
        let host: string;
        try {
            host = new URL(request.url).host;
        } catch {
            return new Response('Not found', { status: 404 });
        }
        const handler = Object.hasOwn(hosts, host) ? hosts[host] : undefined;
        if (!handler) return new Response('Not found', { status: 404 });
        try {
            return await handler(request);
        } catch {
            return new Response('Not found', { status: 404 });
        }
    };
}
