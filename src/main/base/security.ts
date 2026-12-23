/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/base/security.ts
* 
* Registers the privileged app:// scheme and defines the renderer origin for the main process.
* 
*/
import { net, protocol, session, shell } from 'electron';
import type { App, IpcMainInvokeEvent, WebContents } from 'electron';
import { resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { APP_SCHEME, contentSecurityPolicy } from '@shared/csp';
import type { Logger } from '../core';
import { GAME_ART_HOST, appSchemeRouter } from './app-scheme';
import type { AppRequestHandler } from './app-scheme';
import { checkSteamLaunchLink, checkWebLink } from './external-links';

export { APP_SCHEME, contentSecurityPolicy };
export const APP_ORIGIN = `${APP_SCHEME}://renderer`;

/** Must run before app `ready`. */
export function registerAppScheme(): void {
    protocol.registerSchemesAsPrivileged([
        { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: false } },
    ]);
}

/**
 * Serves the built renderer from `rendererDir`, refusing anything outside it. Every response
 * carries the CSP itself: session.webRequest hooks are not guaranteed to see responses of a
 * `protocol.handle` scheme, so the header is not left to hardenSession alone.
 */
export function rendererFileHandler(rendererDir: string, csp: string = contentSecurityPolicy(undefined)): AppRequestHandler {
    const root = resolve(rendererDir);
    return async (request) => {
        const url = new URL(request.url);
        const path = decodeURIComponent(url.pathname).replace(/^\/+/, '');
        // Page paths (/play, /mods/installed) have no file extension: they all load the app's page.
        const relative = path === '' || !/\.[a-z0-9]+$/i.test(path) ? 'index.html' : path;
        const target = resolve(root, relative);
        if (target !== root && !target.startsWith(root + sep)) return new Response('Forbidden', { status: 403 });
        const file = await net.fetch(pathToFileURL(target).toString());
        const headers = new Headers(file.headers);
        headers.set('Content-Security-Policy', csp);
        return new Response(file.body, { status: file.status, statusText: file.statusText, headers });
    };
}

/**
 * The single app:// handler: `renderer` (the built UI; packaged runs only, pass null in dev)
 * and `game-art` (always). Call once, after app `ready`.
 */
export function registerAppProtocol(options: { rendererDir: string | null; gameArt: AppRequestHandler }): void {
    const hosts: Record<string, AppRequestHandler> = { [GAME_ART_HOST]: options.gameArt };
    if (options.rendererDir) hosts['renderer'] = rendererFileHandler(options.rendererDir);
    protocol.handle(APP_SCHEME, appSchemeRouter(hosts));
}

export function rendererUrl(devServerUrl: string | undefined): string {
    return devServerUrl ?? `${APP_ORIGIN}/`;
}

/** Applies CSP and denies every permission request for the default session. */
export function hardenSession(devServerUrl: string | undefined): void {
    const csp = contentSecurityPolicy(devServerUrl);
    const ses = session.defaultSession;
    ses.webRequest.onHeadersReceived((details, callback) => {
        const isDocument = details.resourceType === 'mainFrame' || details.resourceType === 'subFrame';
        if (!isDocument) return callback({});
        callback({ responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [csp] } });
    });
    ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    ses.setPermissionCheckHandler(() => false);
}

function isAppUrl(url: string, devServerUrl: string | undefined): boolean {
    try {
        const parsed = new URL(url);
        if (devServerUrl) return parsed.origin === new URL(devServerUrl).origin;
        return parsed.protocol === `${APP_SCHEME}:` && parsed.host === 'renderer';
    } catch {
        return false;
    }
}

export function isTrustedSender(event: IpcMainInvokeEvent, devServerUrl: string | undefined): boolean {
    const frame = event.senderFrame;
    if (!frame || frame.parent !== null) return false;
    return isAppUrl(frame.url, devServerUrl);
}

/** Opens a URL in the OS browser if, and only if, it is a plain web link (renderer and page links). */
export async function openExternalSafe(url: string): Promise<void> {
    await shell.openExternal(checkWebLink(url));
}

/** Starts a Steam game (`steam://rungameid/<id>`). For the games service only; never reachable from IPC. */
export async function openSteamLaunch(url: string): Promise<void> {
    await shell.openExternal(checkSteamLaunchLink(url));
}

/** Locks every WebContents to the app: no navigation, no new windows, no webviews. */
export function lockDownWebContents(app: App, devServerUrl: string | undefined, logger: Logger): void {
    app.on('web-contents-created', (_event, contents: WebContents) => {
        contents.on('will-navigate', (event, url) => {
            if (isAppUrl(url, devServerUrl)) return;
            event.preventDefault();
            openExternalSafe(url).catch((error: unknown) => logger.warn(`blocked navigation to ${url}`, error));
        });
        contents.on('will-redirect', (event, url) => {
            if (!isAppUrl(url, devServerUrl)) event.preventDefault();
        });
        contents.on('will-attach-webview', (event) => event.preventDefault());
        contents.setWindowOpenHandler(({ url }) => {
            openExternalSafe(url).catch((error: unknown) => logger.warn(`blocked window.open for ${url}`, error));
            return { action: 'deny' };
        });
    });
}
