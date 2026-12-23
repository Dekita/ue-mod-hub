/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/net/electron-fetch.test.ts
*
* Tests for the fetch on Electron's net.request, with the request faked: a body that is given up
* stops the request under it.
*
*/
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { beforeEach, describe, expect, it, vi } from 'vitest';

class FakeRequest extends EventEmitter {
    abort = vi.fn();
    setHeader = vi.fn();
    followRedirect = vi.fn();
    end = vi.fn();
}

const made: FakeRequest[] = [];

vi.mock('electron', () => ({
    net: {
        request: () => {
            const request = new FakeRequest();
            made.push(request);
            return request;
        },
    },
}));

const { electronFetch } = await import('./electron-fetch');

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * A response body that sends `chunks` and then stays open (or ends, with `end`). Each step comes
 * in a turn of its own, the way the network's events do.
 */
async function respond(request: FakeRequest, chunks: string[], end: boolean): Promise<Readable> {
    const body = new Readable({ read: () => undefined });
    Object.assign(body, { statusCode: 200, statusMessage: 'OK', headers: {} });
    request.emit('response', body);
    await tick();
    for (const chunk of chunks) {
        body.push(chunk);
        await tick();
    }
    if (end) body.push(null);
    return body;
}

beforeEach(() => {
    made.length = 0;
});

describe('electronFetch', () => {
    it('leaves a request that was read to its end alone, and stops listening to the signal', async () => {
        const controller = new AbortController();
        const removed = vi.spyOn(controller.signal, 'removeEventListener');
        const pending = electronFetch('https://example.test/file', { signal: controller.signal });
        const request = made[0] as FakeRequest;
        await respond(request, ['abc', 'def'], true);
        expect(await (await pending).text()).toBe('abcdef');
        await tick();
        expect(request.abort).not.toHaveBeenCalled();
        expect(removed).toHaveBeenCalledWith('abort', expect.any(Function));
        // an abort that comes afterwards has nothing left to stop
        controller.abort();
        expect(request.abort).not.toHaveBeenCalled();
    });

    it('aborts the request when its body is cancelled before the end', async () => {
        const controller = new AbortController();
        const removed = vi.spyOn(controller.signal, 'removeEventListener');
        const pending = electronFetch('https://example.test/file', { signal: controller.signal });
        const request = made[0] as FakeRequest;
        await respond(request, ['abc'], false);
        const response = await pending;
        await response.body?.cancel();
        await tick();
        expect(request.abort).toHaveBeenCalledTimes(1);
        expect(removed).toHaveBeenCalledWith('abort', expect.any(Function));
    });

    it('aborts the request when whoever reads the body fails', async () => {
        const pending = electronFetch('https://example.test/file');
        const request = made[0] as FakeRequest;
        await respond(request, ['abc'], false);
        const response = await pending;
        const reader = Readable.fromWeb(response.body as never);
        reader.destroy(new Error('disk full'));
        reader.on('error', () => undefined);
        await tick();
        await tick();
        expect(request.abort).toHaveBeenCalledTimes(1);
    });

    it('aborts the request and fails the body when the signal fires', async () => {
        const controller = new AbortController();
        const pending = electronFetch('https://example.test/file', { signal: controller.signal });
        const request = made[0] as FakeRequest;
        await respond(request, ['abc'], false);
        const response = await pending;
        controller.abort();
        expect(request.abort).toHaveBeenCalled();
        await expect(response.text()).rejects.toThrow();
    });
});
