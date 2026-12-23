/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/net/download.test.ts
* 
* Tests for the downloader's file and text download behavior.
* 
*/
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppError } from '@shared/errors';
import { createDownloader, sweepStaleParts } from './download';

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

    it('gives each download a part file of its own, so two to one destination do not write into each other', async () => {
        // Each response sends its first bytes and then holds the rest back until the test has looked
        // at the folder, so both downloads are certain to be mid-way at that moment (no timing involved).
        const held: ServerResponse[] = [];
        routes.set('/slow', (_req, res) => {
            res.writeHead(200, { 'content-length': String(payload.length) });
            res.write(payload.subarray(0, 1000));
            held.push(res);
        });
        const dest = join(dir, 'same.zip');
        const downloads = Promise.allSettled([dl().toFile(`${base}/slow`, dest), dl().toFile(`${base}/slow`, dest)]);
        let parts: string[] = [];
        for (const deadline = Date.now() + 10_000; Date.now() < deadline; ) {
            parts = (await filesIn()).filter((name) => name.endsWith('.part'));
            if (parts.length === 2 && held.length === 2) break;
            await new Promise((resolve) => setTimeout(resolve, 5));
        }
        for (const res of held) res.end(payload.subarray(1000));
        const results = await downloads;
        expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
        expect(new Set(parts).size).toBe(2);
        expect(await readFile(dest)).toEqual(payload);
        expect(await filesIn()).toEqual(['same.zip']);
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

    it('fails a download that stops sending data', async () => {
        routes.set('/stall', (_req, res) => {
            res.writeHead(200, { 'content-length': String(payload.length * 10) });
            res.write(payload);
            // then nothing more, without closing the connection
        });
        const error = await expectCode(createDownloader({ allowHttp: true, stallTimeoutMs: 100 }).toFile(`${base}/stall`, join(dir, 'st.zip')), 'NETWORK');
        expect(error.message).toContain('stalled');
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

    it('aborts the request itself whenever a download or a text request is given up', async () => {
        // A fetch whose body does not stop when it is cancelled, like a request that is only stopped by its signal.
        const signals: AbortSignal[] = [];
        const endless =
            (status: number, headers: Record<string, string> = {}) =>
            async (_url: string, init?: RequestInit) => {
                signals.push(init?.signal as AbortSignal);
                const body = new ReadableStream<Uint8Array>({ pull: (controller) => controller.enqueue(payload) }, { highWaterMark: 1 });
                return new Response(body, { status, headers });
            };
        const given = async (fetch: ReturnType<typeof endless>, run: (d: ReturnType<typeof createDownloader>) => Promise<unknown>, code: string) => {
            await expectCode(run(createDownloader({ allowHttp: true, fetch })), code);
            expect(signals.at(-1)?.aborted).toBe(true);
        };
        const dest = join(dir, 'b.zip');
        await given(endless(200), (d) => d.toFile(`${base}/x`, dest, { maxBytes: payload.length * 2 }), 'NETWORK');
        await given(endless(200, { 'content-length': '999999' }), (d) => d.toFile(`${base}/x`, dest, { maxBytes: 100 }), 'NETWORK');
        await given(endless(503), (d) => d.toFile(`${base}/x`, dest), 'NETWORK');
        await given(endless(200), (d) => d.text(`${base}/x`, { maxBytes: 1000 }), 'NETWORK');
        await given(endless(500), (d) => d.text(`${base}/x`), 'NETWORK');
        expect(signals).toHaveLength(5);
    });

    it('maps write failures to IO', async () => {
        routes.set('/file', (_req, res) => res.writeHead(200).end(payload));
        // dest's parent is a file, so the .part cannot be created
        await dl().toFile(`${base}/file`, join(dir, 'blocker'));
        await expectCode(dl().toFile(`${base}/file`, join(dir, 'blocker', 'x.zip')), 'IO');
    });
});

describe('sweepStaleParts', () => {
    const old = new Date(Date.now() - 3 * 60 * 60 * 1000);

    it('removes part files left behind in the folder and its subfolders, and nothing else', async () => {
        const mods = join(dir, 'palworld', 'mods');
        await mkdir(mods, { recursive: true });
        const orphan = join(mods, '12-34-mod.zip.0123456789ab.part');
        const top = join(dir, 'loose.zip.ba9876543210.part');
        const fresh = join(mods, '56-78-mod.zip.aaaaaaaaaaaa.part');
        const keep = [join(mods, '12-34-mod.zip'), join(mods, 'notes.part'), join(mods, 'mod.zip.part'), join(dir, 'uemodhub.cache.json')];
        for (const file of [orphan, top, fresh, ...keep]) await writeFile(file, 'x');
        for (const file of [orphan, top, ...keep]) await utimes(file, old, old);

        const removed = await sweepStaleParts(dir);
        expect(removed.sort()).toEqual([orphan, top].sort());
        expect((await readdir(mods)).sort()).toEqual(['12-34-mod.zip', '56-78-mod.zip.aaaaaaaaaaaa.part', 'mod.zip.part', 'notes.part']);
        expect(await filesIn()).toEqual(['palworld', 'uemodhub.cache.json']);
    });

    it('leaves the part file of a download that is running, however old it looks', async () => {
        let release!: () => void;
        routes.set('/slow', (_req, res) => {
            res.writeHead(200, { 'content-length': String(payload.length) });
            res.write(payload.subarray(0, 1000));
            release = () => res.end(payload.subarray(1000));
        });
        const dest = join(dir, 'running.zip');
        const download = dl().toFile(`${base}/slow`, dest);
        let part: string | undefined;
        for (const deadline = Date.now() + 10_000; Date.now() < deadline && !part; ) {
            part = (await filesIn()).find((name) => name.endsWith('.part'));
            if (!part) await new Promise((resolve) => setTimeout(resolve, 5));
        }
        expect(part).toBeDefined();
        expect(await sweepStaleParts(dir, { minAgeMs: 0 })).toEqual([]);
        release();
        await download;
        expect(await readFile(dest)).toEqual(payload);
        expect(await filesIn()).toEqual(['running.zip']);
    });

    it('is quiet about a folder that does not exist', async () => {
        expect(await sweepStaleParts(join(dir, 'missing'))).toEqual([]);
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
