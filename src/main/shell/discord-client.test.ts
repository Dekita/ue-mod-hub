/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/shell/discord-client.test.ts
*
* Tests for the error listener kept on the Discord connection's socket.
*
*/
import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { watchSocketErrors } from './discord-client';

/** The library's transport as far as it matters here: it takes a socket, then says `open`. */
class FakeTransport extends EventEmitter {
    socket: EventEmitter | undefined;
    connect(): EventEmitter {
        this.socket = new EventEmitter();
        this.emit('open');
        return this.socket;
    }
}

describe('watchSocketErrors', () => {
    it('handles an error of the socket that comes after it connected, instead of leaving it uncaught', () => {
        const transport = new FakeTransport();
        const onError = vi.fn();
        watchSocketErrors(transport, onError);
        const socket = transport.connect();
        // Without a listener this emit throws: that is the uncaught exception that ended the app.
        expect(() => socket.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }))).not.toThrow();
        expect(() => socket.emit('error', new Error('read ECONNRESET'))).not.toThrow();
        expect(onError).toHaveBeenCalledTimes(2);
    });

    it('listens once per socket, also to one the transport takes later or already has', () => {
        const transport = new FakeTransport();
        transport.socket = new EventEmitter();
        const first = transport.socket;
        const onError = vi.fn();
        watchSocketErrors(transport, onError);
        transport.emit('open');
        expect(first.listenerCount('error')).toBe(1);
        const second = transport.connect();
        expect(second.listenerCount('error')).toBe(1);
        second.emit('error', new Error('write EPIPE'));
        expect(onError).toHaveBeenCalledTimes(1);
    });
});
