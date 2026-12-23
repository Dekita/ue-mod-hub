/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/base/security.test.ts
*
* Tests for the renderer's security boundary: which frames may call IPC, the content security
* policy, and the app://renderer file handler staying inside the built UI's folder.
*
*/
import type { IpcMainInvokeEvent } from 'electron';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appSchemeRouter } from './app-scheme';
import { APP_ORIGIN, contentSecurityPolicy, isTrustedSender, rendererFileHandler, rendererUrl } from './security';

const fetched: string[] = [];

vi.mock('electron', () => ({
    net: {
        // Stands in for Chromium reading a file: URL.
        fetch: async (url: string) => {
            fetched.push(url);
            try {
                return new Response(readFileSync(fileURLToPath(url)), { status: 200, headers: { 'content-type': 'text/plain' } });
            } catch {
                return new Response('missing', { status: 404 });
            }
        },
    },
    protocol: {},
    session: {},
    shell: {},
}));

const DEV = 'http://localhost:5173';

function eventFrom(url: string | null, parent: unknown = null): IpcMainInvokeEvent {
    return { senderFrame: url === null ? null : { url, parent } } as unknown as IpcMainInvokeEvent;
}

describe('isTrustedSender', () => {
    it('accepts only the top frame of the packaged renderer', () => {
        for (const url of ['app://renderer/', 'app://renderer/index.html', 'app://renderer/mods/installed?x=1#y']) {
            expect(isTrustedSender(eventFrom(url), undefined), url).toBe(true);
        }
        for (const url of [
            'app://game-art/foo/card.webp',
            'app://renderer.evil.example/',
            'app://evil/renderer/',
            'app://user@evil/',
            'app://renderer:8080/',
            'apps://renderer/',
            'https://renderer/',
            'http://localhost:5173/',
            'file:///C:/app/index.html',
            'data:text/html,<script>1</script>',
            'about:blank',
            'javascript:alert(1)',
            'not a url',
            '',
        ]) {
            expect(isTrustedSender(eventFrom(url), undefined), url).toBe(false);
        }
    });

    it('refuses sub-frames and senders whose frame is gone', () => {
        expect(isTrustedSender(eventFrom('app://renderer/', { url: 'app://renderer/' }), undefined)).toBe(false);
        expect(isTrustedSender(eventFrom(null), undefined)).toBe(false);
        expect(isTrustedSender({} as IpcMainInvokeEvent, undefined)).toBe(false);
    });

    it('in development trusts the dev server origin, and only that', () => {
        expect(isTrustedSender(eventFrom('http://localhost:5173/play'), DEV)).toBe(true);
        for (const url of [
            'http://localhost:5174/',
            'https://localhost:5173/',
            'http://127.0.0.1:5173/',
            'http://localhost:5173.evil.example/',
            'http://localhost:5173@evil.example/',
            'http://evil.example/?http://localhost:5173/',
            'app://renderer/',
        ]) {
            expect(isTrustedSender(eventFrom(url), DEV), url).toBe(false);
        }
        expect(isTrustedSender(eventFrom('http://localhost:5173/', {}), DEV)).toBe(false);
    });
});

describe('contentSecurityPolicy', () => {
    const directives = (csp: string): Map<string, string[]> =>
        new Map(
            csp.split('; ').map((part) => {
                const [name, ...values] = part.split(' ');
                return [name!, values];
            }),
        );

    it('allows no inline or remote script and no eval in production', () => {
        const csp = directives(contentSecurityPolicy(undefined));
        expect(csp.get('default-src')).toEqual(["'self'"]);
        expect(csp.get('script-src')).toEqual(["'self'"]);
        expect(csp.get('connect-src')).toEqual(["'self'"]);
        expect(csp.get('object-src')).toEqual(["'none'"]);
        expect(csp.get('base-uri')).toEqual(["'none'"]);
        expect(csp.get('form-action')).toEqual(["'none'"]);
        expect(csp.get('frame-src')).toEqual(["'none'"]);
        expect(csp.get('frame-ancestors')).toEqual(["'none'"]);
        // Pictures: the app's own and Nexus Mods (and its subdomains), never any https site.
        expect(csp.get('img-src')).toEqual(["'self'", 'app:', 'data:', 'https://nexusmods.com', 'https://*.nexusmods.com']);
        expect(csp.get('font-src')).toEqual(["'self'", 'data:']);
        expect(csp.get('media-src')).toEqual(["'self'"]);
        // No source that stands for every site: a bare `*`, or a scheme on its own.
        expect(contentSecurityPolicy(undefined)).not.toMatch(/unsafe-eval|(^| )\*(;| |$)|(^| )https?:(;| |$)|http:|ws:/);
    });

    it('adds only the dev server and its websocket in development', () => {
        const csp = directives(contentSecurityPolicy(`${DEV}/some/path?x=1`));
        expect(csp.get('script-src')).toEqual(["'self'", "'unsafe-inline'", DEV]);
        expect(csp.get('connect-src')).toEqual(["'self'", DEV, 'ws://localhost:5173']);
        const prod = directives(contentSecurityPolicy(undefined));
        for (const [name, values] of csp) {
            if (name !== 'script-src' && name !== 'connect-src') expect(values, name).toEqual(prod.get(name));
        }
        expect(contentSecurityPolicy(DEV)).not.toContain('unsafe-eval');
    });

    it('is one header line', () => {
        expect(contentSecurityPolicy(DEV)).not.toMatch(/[\r\n]/);
    });
});

describe('rendererUrl', () => {
    it('is the app origin unless a dev server is given', () => {
        expect(rendererUrl(undefined)).toBe(`${APP_ORIGIN}/`);
        expect(rendererUrl(DEV)).toBe(DEV);
    });
});

describe('rendererFileHandler', () => {
    let temp: string;
    let root: string;
    let handler: ReturnType<typeof rendererFileHandler>;
    const get = (url: string) => handler({ url } as Request);

    beforeEach(() => {
        temp = mkdtempSync(join(tmpdir(), 'umh-renderer-'));
        root = join(temp, 'renderer');
        mkdirSync(join(root, 'assets'), { recursive: true });
        writeFileSync(join(root, 'index.html'), 'INDEX');
        writeFileSync(join(root, 'assets', 'app.js'), 'JS');
        // a sibling whose name starts like the root, and a file next to the root
        mkdirSync(join(temp, 'renderer-secrets'));
        writeFileSync(join(temp, 'renderer-secrets', 'key.txt'), 'SECRET');
        writeFileSync(join(temp, 'secret.txt'), 'SECRET');
        handler = rendererFileHandler(root, 'test-csp');
        fetched.length = 0;
    });
    afterEach(() => rmSync(temp, { recursive: true, force: true }));

    /** Every file the handler asked Chromium for must be inside the renderer folder. */
    const expectFetchesInside = (): void => {
        for (const url of fetched) {
            const path = resolve(fileURLToPath(url));
            expect(path === resolve(root) || path.startsWith(resolve(root) + sep), url).toBe(true);
        }
    };

    it('serves files of the built UI with the CSP on every response', async () => {
        const js = await get('app://renderer/assets/app.js');
        expect(js.status).toBe(200);
        expect(await js.text()).toBe('JS');
        expect(js.headers.get('content-security-policy')).toBe('test-csp');
        expect(js.headers.get('content-type')).toBe('text/plain');
        const missing = await get('app://renderer/assets/none.js');
        expect(missing.status).toBe(404);
        expect(missing.headers.get('content-security-policy')).toBe('test-csp');
    });

    it('serves the page for paths without a file extension', async () => {
        for (const url of ['app://renderer/', 'app://renderer', 'app://renderer/play', 'app://renderer/mods/installed?tab=1#x']) {
            expect(await (await get(url)).text(), url).toBe('INDEX');
        }
    });

    it('uses the production policy unless told otherwise', async () => {
        const response = await rendererFileHandler(root)({ url: 'app://renderer/' } as Request);
        expect(response.headers.get('content-security-policy')).toBe(contentSecurityPolicy(undefined));
    });

    it('never reads outside the renderer folder', async () => {
        const drive = /^[a-zA-Z]:/.test(root) ? root.slice(0, 2) : 'C:';
        const outsideAbs = join(temp, 'secret.txt').replaceAll('\\', '/');
        const urls = [
            'app://renderer/../secret.txt',
            'app://renderer/assets/../../secret.txt',
            'app://renderer/%2e%2e/secret.txt',
            'app://renderer/%2E%2E/%2e%2e/secret.txt',
            'app://renderer/.%2e/secret.txt',
            'app://renderer/..%2fsecret.txt',
            'app://renderer/..%2Fsecret.txt',
            'app://renderer/assets/..%2f..%2fsecret.txt',
            'app://renderer/..%5csecret.txt',
            'app://renderer/..%5C..%5Csecret.txt',
            'app://renderer/..\\secret.txt',
            'app://renderer/assets\\..\\..\\secret.txt',
            'app://renderer/%252e%252e/secret.txt',
            'app://renderer/..%252fsecret.txt',
            'app://renderer/....//secret.txt',
            'app://renderer/../renderer-secrets/key.txt',
            'app://renderer/..%2frenderer-secrets%2fkey.txt',
            'app://renderer/..%5crenderer-secrets%5ckey.txt',
            `app://renderer/${outsideAbs}`,
            `app://renderer//${outsideAbs}`,
            `app://renderer/${encodeURIComponent(join(temp, 'secret.txt'))}`,
            `app://renderer/${drive}/Windows/win.ini`,
            `app://renderer/${drive}%5cWindows%5cwin.ini`,
            `app://renderer/${drive.replace(':', '%3a')}/Windows/win.ini`,
            `app://renderer/${drive}secret.txt`,
            'app://renderer//etc/passwd.txt',
            'app://renderer/%2fetc%2fpasswd.txt',
            'app://renderer/%5c%5cserver%5cshare%5cfile.txt',
            'app://renderer//server/share/file.txt',
            'app://renderer/file:///etc/passwd.txt',
            'app://renderer/assets/app.js%00/../../../secret.txt',
            'app://renderer/..%00/secret.txt',
            'app://renderer/%00../secret.txt',
        ];
        for (const url of urls) {
            let body = '';
            try {
                const response = await get(url);
                body = await response.text();
            } catch {
                // a refusal by throwing is as good as a 403 (the scheme router turns it into a 404)
            }
            expect(body, url).not.toContain('SECRET');
        }
        expectFetchesInside();
    });

    it('answers 403 for a path that leaves the folder', async () => {
        for (const url of ['app://renderer/..%2fsecret.txt', 'app://renderer/..%5c..%5csecret.txt', 'app://renderer/..%2frenderer-secrets%2fkey.txt']) {
            if (sep !== '\\' && url.includes('%5c')) continue; // a backslash is an ordinary file-name character off Windows
            const response = await get(url);
            expect(response.status, url).toBe(403);
        }
        expect(fetched).toEqual([]);
    });

    it('gives a 404 through the scheme router for a path that cannot be decoded or holds a null byte', async () => {
        const route = appSchemeRouter({ renderer: handler });
        for (const url of ['app://renderer/%E0%A4%A.js', 'app://renderer/%.js', 'app://renderer/assets/app.js%00.txt']) {
            const response = await route({ url } as Request);
            expect([403, 404], url).toContain(response.status);
            expect(await response.text(), url).not.toBe('JS');
        }
        expectFetchesInside();
    });
});
