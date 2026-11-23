import { net, protocol, session, shell } from 'electron';
import type { App, IpcMainInvokeEvent, WebContents } from 'electron';
import { resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { AppError } from '@shared/errors';
import type { Logger } from '../core';
import { GAME_ART_HOST, appSchemeRouter } from './app-scheme';
import type { AppRequestHandler } from './app-scheme';

export const APP_SCHEME = 'app';
export const APP_ORIGIN = `${APP_SCHEME}://renderer`;

/** Hosts that `steam://`-style store launches are allowed for. */
const EXTERNAL_PROTOCOLS = new Set(['https:', 'http:']);
const STORE_LINK = /^steam:\/\/(rungameid|run|store|openurl)\/[\w\-./:?=&%]+$/i;

/** Must run before app `ready`. */
export function registerAppScheme(): void {
    protocol.registerSchemesAsPrivileged([
        { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: false } },
    ]);
}

/** Serves the built renderer from `rendererDir`, refusing anything outside it. */
export function rendererFileHandler(rendererDir: string): AppRequestHandler {
    const root = resolve(rendererDir);
    return async (request) => {
        const url = new URL(request.url);
        const relative = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html';
        const target = resolve(root, relative);
        if (target !== root && !target.startsWith(root + sep)) return new Response('Forbidden', { status: 403 });
        return net.fetch(pathToFileURL(target).toString());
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
    return devServerUrl ?? `${APP_ORIGIN}/index.html`;
}

function contentSecurityPolicy(devServerUrl: string | undefined): string {
    const dev = devServerUrl ? new URL(devServerUrl) : null;
    const devHttp = dev ? ` ${dev.origin}` : '';
    const devWs = dev ? ` ws://${dev.host}` : '';
    return [
        `default-src 'self'`,
        // Vite's dev client needs inline scripts for React refresh; production allows none.
        `script-src 'self'${dev ? ` 'unsafe-inline'${devHttp}` : ''}`,
        `style-src 'self' 'unsafe-inline'`,
        `img-src 'self' ${APP_SCHEME}: data: https:`,
        `font-src 'self' data:`,
        `media-src 'self'`,
        `connect-src 'self'${devHttp}${devWs}`,
        `object-src 'none'`,
        `base-uri 'none'`,
        `form-action 'none'`,
        `frame-src 'none'`,
        `frame-ancestors 'none'`,
    ].join('; ');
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

/** Opens a URL in the OS browser if, and only if, it is a plain web or store link. */
export async function openExternalSafe(url: string): Promise<void> {
    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        throw new AppError('INVALID_ARGS', 'Not a valid link');
    }
    const allowed = EXTERNAL_PROTOCOLS.has(parsed.protocol) || STORE_LINK.test(url);
    if (!allowed) throw new AppError('FORBIDDEN', `Links of type "${parsed.protocol}" are not opened`);
    await shell.openExternal(parsed.toString());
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
