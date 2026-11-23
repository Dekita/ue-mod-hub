import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppError } from '@shared/errors';
import { createDownloader } from './download';

type Handler = (req: IncomingMessage, res: ServerResponse) => void;

const routes = new Map<string, Handler>();
let server: Server;
let base: string;
let dir: string;

beforeAll(async () => {
    server = createServer((req, res) => {
        const handler = routes.get((req.url ?? '').split('?')[0] ?? '');
        if (handler) handler(req, res);
        else res.writeHead(404).end('nope');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'uemh-dl-'));
    routes.clear();
});

afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
});

const payload = Buffer.alloc(64 * 1024, 7);
const dl = () => createDownloader({ allowHttp: true });

async function expectCode(promise: Promise<unknown>, code: string): Promise<AppError> {
    const error = await promise.then(
        () => null,
        (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe(code);
    return error as AppError;
}

async function filesIn(): Promise<string[]> {
    return readdir(dir);
}

describe('toFile', () => {
    it('downloads to dest via .part and reports progress', async () => {
        routes.set('/file', (_req, res) => {
            res.writeHead(200, { 'content-length': String(payload.length) });
            res.end(payload);
        });
        const dest = join(dir, 'mod.zip');
        const progress: number[] = [];
        const result = await dl().toFile(`${base}/file`, dest, { onProgress: (p) => progress.push(p.receivedBytes) });
        expect(result.sizeBytes).toBe(payload.length);
        expect(await readFile(dest)).toEqual(payload);
        expect(progress.at(-1)).toBe(payload.length);
        expect(await filesIn()).toEqual(['mod.zip']);
    });

    it('follows redirects', async () => {
        routes.set('/a', (_req, res) => res.writeHead(302, { location: '/b?token=secret' }).end());
        routes.set('/b', (_req, res) => res.writeHead(200).end(payload));
        const dest = join(dir, 'r.zip');
        await dl().toFile(`${base}/a`, dest);
        expect((await readFile(dest)).length).toBe(payload.length);
    });

    it('caps redirects', async () => {
        routes.set('/loop', (_req, res) => res.writeHead(302, { location: '/loop' }).end());
        await expectCode(dl().toFile(`${base}/loop`, join(dir, 'x')), 'NETWORK');
        expect(await filesIn()).toEqual([]);
    });

    it('refuses http unless allowed, including redirect hops', async () => {
        await expectCode(createDownloader().toFile(`${base}/file`, join(dir, 'x')), 'NETWORK');
        const fetchStub = async (url: string): Promise<Response> => {
            if (url.startsWith('https://cdn.test/')) return new Response(null, { status: 302, headers: { location: `${base}/file` } });
            throw new Error('unexpected');
        };
        const error = await expectCode(createDownloader({ fetch: fetchStub }).toFile('https://cdn.test/f?key=abc', join(dir, 'x')), 'NETWORK');
        expect(error.message).not.toContain('key=abc');
        expect(await filesIn()).toEqual([]);
    });

    it('rejects non-200 without leaving files and without query strings in the message', async () => {
        routes.set('/forbidden', (_req, res) => res.writeHead(403).end('no'));
        const error = await expectCode(dl().toFile(`${base}/forbidden?md5=abc&expires=1`, join(dir, 'f.zip')), 'NETWORK');
        expect(error.message).toContain('403');
        expect(error.message).not.toContain('md5');
        expect(await filesIn()).toEqual([]);
    });

    it('fails on a truncated body', async () => {
        routes.set('/short', (_req, res) => {
            res.writeHead(200, { 'content-length': String(payload.length) });
            res.write(payload.subarray(0, 1000));
            setTimeout(() => res.socket?.destroy(), 20);
        });
        await expectCode(dl().toFile(`${base}/short`, join(dir, 's.zip')), 'NETWORK');
        expect(await filesIn()).toEqual([]);
    });

    it('cancels mid-stream', async () => {
        routes.set('/slow', (_req, res) => {
            res.writeHead(200, { 'content-length': String(payload.length * 10) });
            res.write(payload);
            // never finishes
        });
        const controller = new AbortController();
        const promise = dl().toFile(`${base}/slow`, join(dir, 'c.zip'), {
            signal: controller.signal,
            onProgress: () => controller.abort(),
        });
        await expectCode(promise, 'CANCELLED');
        expect(await filesIn()).toEqual([]);
    });

    it('enforces maxBytes from content-length and from the stream', async () => {
        routes.set('/big', (_req, res) => res.writeHead(200, { 'content-length': String(payload.length) }).end(payload));
        routes.set('/chunked', (_req, res) => {
            res.writeHead(200);
            res.write(payload);
            res.end(payload);
        });
        await expectCode(dl().toFile(`${base}/big`, join(dir, 'b.zip'), { maxBytes: 100 }), 'NETWORK');
        await expectCode(dl().toFile(`${base}/chunked`, join(dir, 'b.zip'), { maxBytes: payload.length + 10 }), 'NETWORK');
        expect(await filesIn()).toEqual([]);
    });

    it('maps write failures to IO', async () => {
        routes.set('/file', (_req, res) => res.writeHead(200).end(payload));
        // dest's parent is a file, so the .part cannot be created
        await dl().toFile(`${base}/file`, join(dir, 'blocker'));
        await expectCode(dl().toFile(`${base}/file`, join(dir, 'blocker', 'x.zip')), 'IO');
    });
});

describe('text', () => {
    it('returns the body and sends headers', async () => {
        routes.set('/json', (req, res) => res.writeHead(200).end(JSON.stringify({ h: req.headers['x-test'] })));
        const body = await dl().text(`${base}/json`, { headers: { 'x-test': 'yes' } });
        expect(JSON.parse(body)).toEqual({ h: 'yes' });
    });

    it('caps size', async () => {
        routes.set('/big', (_req, res) => {
            res.writeHead(200);
            res.end(payload);
        });
        await expectCode(dl().text(`${base}/big`, { maxBytes: 1000 }), 'NETWORK');
    });

    it('times out', async () => {
        routes.set('/hang', () => undefined);
        await expectCode(dl().text(`${base}/hang`, { timeoutMs: 100 }), 'NETWORK');
    });

    it('maps non-2xx to NETWORK', async () => {
        await expectCode(dl().text(`${base}/missing`), 'NETWORK');
    });
});
