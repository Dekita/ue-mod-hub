import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { nullLogger } from '../base/logger';
import { ProxyGate, UPDATER_PARTITION, proxyConfig, watchProxy } from './proxy';
import type { ProxyConfig } from './proxy';
import { SettingsStore } from './store';
import { defaultSettings, settingsSchema, tolerantSettingsSchema } from './schema';
import { normaliseProxyUrl } from '@shared/proxy';

describe('normaliseProxyUrl', () => {
    it('accepts scheme://host:port for http, https and socks', () => {
        expect(normaliseProxyUrl(' http://127.0.0.1:7890/ ')).toBe('http://127.0.0.1:7890');
        expect(normaliseProxyUrl('socks5://proxy.lan:1080')).toBe('socks5://proxy.lan:1080');
        expect(normaliseProxyUrl('https://[::1]:8443')).toBe('https://[::1]:8443');
    });

    it('refuses other schemes, missing ports, paths and passwords', () => {
        for (const bad of ['ftp://h:21', 'http://h', 'http://h:80/path', 'http://user:pass@h:80', 'h:80', '', 'http://h:80?x=1']) {
            expect(normaliseProxyUrl(bad)).toBeNull();
        }
    });
});

describe('network setting', () => {
    const defaults = defaultSettings('C:\\cache');

    it('defaults to the system proxy, also for settings files from before it existed', () => {
        expect(defaults.network).toEqual({ proxy: 'system', proxyUrl: '' });
        const { network: _dropped, ...older } = defaults;
        expect(tolerantSettingsSchema(defaults).parse(older).network).toEqual({ proxy: 'system', proxyUrl: '' });
    });

    it('needs a valid address for a custom proxy', () => {
        expect(settingsSchema.safeParse({ ...defaults, network: { proxy: 'custom', proxyUrl: 'nope' } }).success).toBe(false);
        expect(settingsSchema.safeParse({ ...defaults, network: { proxy: 'custom', proxyUrl: 'http://h:1' } }).success).toBe(true);
        expect(settingsSchema.safeParse({ ...defaults, network: { proxy: 'none', proxyUrl: 'nope' } }).success).toBe(true);
    });
});

describe('proxyConfig', () => {
    it("maps the setting to the config every session gets (the default one and the updater's)", () => {
        expect(proxyConfig({ proxy: 'none', proxyUrl: 'http://h:1' })).toEqual({ mode: 'direct' });
        expect(proxyConfig({ proxy: 'system', proxyUrl: 'http://h:1' })).toEqual({ mode: 'system' });
        expect(proxyConfig({ proxy: 'custom', proxyUrl: ' socks5://proxy.lan:1080/ ' })).toEqual({ mode: 'fixed_servers', proxyRules: 'socks5://proxy.lan:1080', proxyBypassRules: '<local>' });
        expect(proxyConfig({ proxy: 'custom', proxyUrl: 'nope' })).toEqual({ mode: 'system' });
        expect(UPDATER_PARTITION).toBe('electron-updater');
    });
});

describe('ProxyGate', () => {
    const custom = { proxy: 'custom' as const, proxyUrl: 'socks5://proxy.lan:1080' };
    const system = { proxy: 'system' as const, proxyUrl: '' };
    const outcome = (promise: Promise<void>): Promise<string> =>
        Promise.race([promise.then(() => 'ready', (error: unknown) => `refused: ${(error as { code?: string }).code ?? ''}`), new Promise<string>((resolve) => setTimeout(() => resolve('waiting'), 20))]);

    it('holds requests until the first setting is applied, including those made before it was set', async () => {
        const gate = new ProxyGate();
        const early = gate.ready();
        expect(await outcome(early)).toBe('waiting');
        let applied!: () => void;
        const seen: ProxyConfig[] = [];
        const set = gate.set(custom, (config) => new Promise<void>((resolve) => (seen.push(config), (applied = resolve))), nullLogger);
        await Promise.resolve();
        expect(seen).toEqual([{ mode: 'fixed_servers', proxyRules: 'socks5://proxy.lan:1080', proxyBypassRules: '<local>' }]);
        expect(await outcome(early)).toBe('waiting');
        expect(await outcome(gate.ready())).toBe('waiting');
        applied();
        await set;
        expect(await outcome(early)).toBe('ready');
        expect(await outcome(gate.ready())).toBe('ready');
        expect(gate.blocked).toBe(false);
    });

    it('refuses requests while a custom proxy could not be applied, and lets them through once a setting applies', async () => {
        const gate = new ProxyGate();
        const early = gate.ready();
        await gate.set(custom, () => Promise.reject(new Error('ERR_FAILED')), nullLogger);
        expect(gate.blocked).toBe(true);
        expect(await outcome(early)).toBe('refused: NETWORK');
        expect(await outcome(gate.ready())).toBe('refused: NETWORK');
        await gate.set(custom, () => Promise.resolve(), nullLogger);
        expect(gate.blocked).toBe(false);
        expect(await outcome(gate.ready())).toBe('ready');
    });

    it('only logs a failure when no custom proxy is asked for: there is nothing to go around', async () => {
        const gate = new ProxyGate();
        const warn = vi.fn();
        await gate.set(system, () => Promise.reject(new Error('ERR_FAILED')), { ...nullLogger, warn });
        expect(warn).toHaveBeenCalledTimes(1);
        expect(gate.blocked).toBe(false);
        expect(await outcome(gate.ready())).toBe('ready');
    });

    it('fails a request rather than keeping it waiting for a setting that never finishes applying', async () => {
        const gate = new ProxyGate(10);
        void gate.set(custom, () => new Promise<void>(() => undefined), nullLogger);
        expect(await outcome(gate.ready())).toBe('refused: NETWORK');
    });

    it('applies settings in the order they were made, and requests wait for the latest', async () => {
        const gate = new ProxyGate();
        const order: string[] = [];
        let finishFirst!: () => void;
        const first = gate.set(custom, () => new Promise<void>((resolve) => (finishFirst = () => (order.push('custom'), resolve()))), nullLogger);
        const second = gate.set({ proxy: 'none', proxyUrl: '' }, async (config) => void order.push(config.mode), nullLogger);
        expect(await outcome(gate.ready())).toBe('waiting');
        finishFirst();
        await Promise.all([first, second]);
        expect(order).toEqual(['custom', 'direct']);
        expect(await outcome(gate.ready())).toBe('ready');
    });
});

describe('watchProxy', () => {
    it('applies the proxy when settings.update changes the network section, and only then', () => {
        const dir = mkdtempSync(join(tmpdir(), 'umh-proxy-'));
        try {
            const store = new SettingsStore({ stateDir: dir, defaultCacheDir: join(dir, 'cache'), logger: nullLogger });
            const apply = vi.fn();
            watchProxy(store, apply);
            store.update({ network: { proxy: 'custom', proxyUrl: 'socks5://proxy.lan:1080' } });
            expect(apply).toHaveBeenCalledTimes(1);
            expect(apply).toHaveBeenLastCalledWith({ proxy: 'custom', proxyUrl: 'socks5://proxy.lan:1080' });
            store.update({ network: { proxy: 'none' } });
            expect(apply).toHaveBeenLastCalledWith({ proxy: 'none', proxyUrl: 'socks5://proxy.lan:1080' });
            store.update({ locale: 'de' });
            expect(apply).toHaveBeenCalledTimes(2);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
