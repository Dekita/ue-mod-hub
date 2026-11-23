/** Real Discord IPC connection for DiscordPresence, via @xhayper/discord-rpc. */
import { Client } from '@xhayper/discord-rpc';
import type { PresenceConnector } from './discord';

export const connectDiscord: PresenceConnector = async (clientId, onClose) => {
    const client = new Client({ clientId, transport: { type: 'ipc' } });
    let open = true;
    client.on('disconnected', () => {
        if (!open) return;
        open = false;
        onClose();
    });
    try {
        await client.login();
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
