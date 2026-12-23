/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/shell/discord-client.ts
* 
* Provides the real Discord IPC connection for rich presence via the discord-rpc library.
* 
* Real Discord IPC connection for DiscordPresence, via @xhayper/discord-rpc.
* 
*/
import { Client } from '@xhayper/discord-rpc';
import type { PresenceConnector } from './discord';

interface SocketLike {
    on(event: 'error', listener: (error: Error) => void): unknown;
}

/** The parts of the library's IPC transport used here; `socket` is its own (private) field. */
interface TransportLike {
    on(event: 'open', listener: () => void): unknown;
    socket?: SocketLike | undefined;
    heartbeatTimer?: NodeJS.Timeout | undefined;
    timeoutTimer?: NodeJS.Timeout | undefined;
}

/**
 * Keeps an `error` listener on the transport's socket for as long as it lives. The library listens
 * for errors only until the socket has connected; one that comes later (Discord closed or crashed:
 * EPIPE, ECONNRESET) would be an `error` event nobody handles, which Node turns into an uncaught
 * exception, and that ends the app. The transport says `open` right after it took its socket.
 */
export function watchSocketErrors(transport: TransportLike, onError: (error: Error) => void): void {
    const watched = new WeakSet<SocketLike>();
    const watch = (): void => {
        const socket = transport.socket;
        if (!socket || watched.has(socket)) return;
        watched.add(socket);
        socket.on('error', onError);
    };
    transport.on('open', watch);
    watch();
}

export const connectDiscord: PresenceConnector = async (clientId, onClose) => {
    const client = new Client({ clientId, transport: { type: 'ipc' } });
    let open = true;
    const closed = (): void => {
        if (!open) return;
        open = false;
        onClose();
    };
    client.on('disconnected', closed);
    let ready = false;
    const transport = client.transport as unknown as TransportLike;
    watchSocketErrors(transport, () => {
        // A broken pipe closes nothing in the library by itself (its timers go on pinging): end it
        // here. While logging in that rejects the login; afterwards the presence is told it dropped.
        clearInterval(transport.heartbeatTimer);
        clearTimeout(transport.timeoutTimer);
        client.destroy().catch(() => undefined);
        if (ready) closed();
    });
    try {
        await client.login();
        ready = true;
    } catch (error) {
        open = false;
        await client.destroy().catch(() => undefined);
        throw error;
    }
    return {
        async setActivity(activity) {
            if (!client.user) throw new Error('discord client not ready');
            await client.user.setActivity(activity);
        },
        async destroy() {
            open = false;
            await client.destroy();
        },
    };
};
