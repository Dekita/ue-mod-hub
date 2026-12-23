/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/settings/proxy.ts
*
* Watches the network setting and hands every change of it to whoever applies the proxy, and
* holds requests back until the proxy they must go through is in place.
* Electron-free, so the path from `settings.update` to the proxy being applied can be tested.
*
*/
import { normaliseProxyUrl } from '@shared/proxy';
import { AppError } from '@shared/errors';
import type { Settings } from '@shared/types';
import type { Logger, SettingsService } from '../core';

/** The session partition electron-updater makes its requests in (its `getNetSession`). */
export const UPDATER_PARTITION = 'electron-updater';

export type ProxyConfig = { mode: 'direct' } | { mode: 'system' } | { mode: 'fixed_servers'; proxyRules: string; proxyBypassRules: string };

/** The Electron proxy config for the network setting; a custom address that does not parse means the system's. */
export function proxyConfig(network: Settings['network']): ProxyConfig {
    if (network.proxy === 'none') return { mode: 'direct' };
    const custom = network.proxy === 'custom' ? normaliseProxyUrl(network.proxyUrl) : null;
    return custom ? { mode: 'fixed_servers', proxyRules: custom, proxyBypassRules: '<local>' } : { mode: 'system' };
}

/** Calls `apply` whenever the proxy mode or address changes. Returns the unsubscribe function. */
export function watchProxy(settings: Pick<SettingsService, 'onChange'>, apply: (network: Settings['network']) => void): () => void {
    return settings.onChange((next, previous) => {
        if (next.network.proxy !== previous.network.proxy || next.network.proxyUrl !== previous.network.proxyUrl) apply(next.network);
    });
}

/**
 * Holds requests until the chosen proxy is in place. Applying it takes a moment (and can fail), and
 * a request sent in between would go out the old way: directly, for someone who set a proxy up
 * because nothing may. So every request of the main process waits for `ready()` first.
 *
 * When a custom proxy could not be applied, `ready()` rejects until a later setting applies: nothing
 * is sent rather than sent around the proxy. Without a custom proxy there is nothing to go around,
 * so a failure there is only logged.
 */
const PROXY_READY_WAIT_MS = 15_000;

export class ProxyGate {
    private state: Promise<void>;
    /** Lets the requests made before the first `set` wait for it. */
    private open: ((applied: Promise<void>) => void) | null;
    private isBlocked = false;

    constructor(private readonly waitMs = PROXY_READY_WAIT_MS) {
        let open!: (applied: Promise<void>) => void;
        this.state = new Promise<void>((resolve) => {
            open = resolve;
        });
        this.open = open;
    }

    /** Whether requests are refused because the custom proxy could not be applied. */
    get blocked(): boolean {
        return this.isBlocked;
    }

    /**
     * Applies a network setting; `apply` rejects when it did not take. Settings are applied one
     * after the other, in the order they were made. Never rejects.
     */
    set(network: Settings['network'], apply: (config: ProxyConfig) => Promise<void>, logger: Logger): Promise<void> {
        const config = proxyConfig(network);
        const first = this.open;
        this.open = null;
        const before = first ? Promise.resolve() : this.state.catch(() => undefined);
        const applied = before
            .then(() => apply(config))
            .then(
                () => {
                    this.isBlocked = false;
                },
                (error: unknown) => {
                    logger.warn('could not apply the proxy setting', error);
                    this.isBlocked = config.mode === 'fixed_servers';
                    if (this.isBlocked) throw new AppError('NETWORK', 'The proxy from the options could not be set up, so nothing was sent. Check its address, or choose another connection.', { cause: error });
                },
            );
        // The requests already waiting follow the first setting; later ones replace it.
        if (first) first(applied);
        else this.state = applied;
        // Whoever waits in ready() gets the error; nobody waiting is not an unhandled one.
        this.state.catch(() => undefined);
        return applied.catch(() => undefined);
    }

    /**
     * Resolves once the latest setting is applied; rejects (NETWORK) while requests are refused, and
     * when applying takes longer than a request should wait (it then fails like any other request
     * that got no answer, instead of hanging).
     */
    ready(): Promise<void> {
        const state = this.state;
        return new Promise<void>((resolve, reject) => {
            const timer = setTimeout(() => reject(new AppError('NETWORK', 'The proxy from the options is still being set up, so nothing was sent. Try again in a moment.')), this.waitMs);
            timer.unref?.();
            void state.then(resolve, reject).finally(() => clearTimeout(timer));
        });
    }
}

/** The app's gate: set by the shell, waited for by everything that makes requests. */
export const proxyGate = new ProxyGate();
