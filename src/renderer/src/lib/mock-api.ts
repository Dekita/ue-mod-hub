/**
 * Development-only in-memory implementation of `window.api` for `yarn dev:web` (plain browser).
 * Loaded by main.tsx behind `import.meta.env.DEV && !window.api`, so it is never in production.
 *
 * URL switches:  ?mock=fresh   start with no managed games (onboarding)
 *                ?mock=nxm     receive an nxm:// link a few seconds after start
 *                ?mock=nxmloader  receive two DNA loader nxm links (one for a game, one matching none)
 *                ?mock=slow    add 1.5 s latency to every command
 *                ?mock=many    hundreds of installed Palworld mods and a 150+ mod Nexus feed
 *                ?mock=badconfig  "Reload Game Configs" fails with a config error
 *                ?mock=jobs    start with sample activity (a running download, a done and a failed job)
 * Console helpers: window.umhMock.nxm(), .nxmLoader(kind, gameId), .loaderFail(), .job(), .fail(), .reset(), .update()
 */
import type { AppEvents, CommandArgs, CommandName, CommandResult, EventName, PreloadApi } from '@shared/contract';
import type { ErrorCode } from '@shared/errors';
import type { InstalledMod, Job, JobKind, LogSource, ManagedGame, ModloaderKind, ModloaderStatus, NexusState, NxmRequest, Settings, UpdaterState } from '@shared/types';
import {
    CATALOG,
    DEFAULT_SETTINGS,
    UE4SS_SETTINGS,
    appLogLine,
    detectedGames,
    initialAppLog,
    initialGames,
    initialMods,
    initialUe4ssLog,
    manyInstalledMods,
    manyNexusMods,
    nexusFiles,
    nexusMods,
    servers,
    statusFor,
} from './mock-data';

type Handler<K extends CommandName> = (args: CommandArgs<K>) => CommandResult<K> | Promise<CommandResult<K>>;
type Handlers = { [K in CommandName]: Handler<K> };

class MockError extends Error {
    constructor(
        readonly code: ErrorCode,
        message: string,
    ) {
        super(message);
    }
}

const params = new URLSearchParams(window.location.search);
const modes = new Set((params.get('mock') ?? '').split(','));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const clone = <T>(value: T): T => structuredClone(value);
let seq = 100;
const nextId = (prefix: string) => `${prefix}-${++seq}`;

// ───────────────────────────── state ─────────────────────────────

const listeners = new Map<EventName, Set<(payload: unknown) => void>>();
function emit<E extends EventName>(event: E, payload: AppEvents[E]) {
    for (const listener of listeners.get(event) ?? []) listener(clone(payload));
}

const state = {
    settings: clone(DEFAULT_SETTINGS) as Settings,
    games: initialGames(),
    mods: initialMods(),
    jobs: [] as Job[],
    nexus: {
        hasKey: true,
        account: { userId: 72870268, name: 'DemoModder', isPremium: false, isSupporter: true, avatarUrl: null },
        rateLimits: { dailyRemaining: 19_412, dailyLimit: 20_000, hourlyRemaining: 482, hourlyLimit: 500 },
    } as NexusState,
    updater: { phase: 'available', currentVersion: '0.11.0', availableVersion: '0.12.0', progress: null, error: null } as UpdaterState,
    logs: { app: initialAppLog(), ue4ss: initialUe4ssLog() } as Record<LogSource, string>,
    watching: new Map<string, number>(),
    maximized: false,
    pendingNxm: [] as NxmRequest[],
    ue4ss: new Map<string, Record<string, Record<string, string>>>(),
};

/** Catalog of Nexus mods for a game (bigger with ?mock=many). */
const catalogFor = (slug: string) => (modes.has('many') ? manyNexusMods(slug) : nexusMods(slug));

if (modes.has('many')) {
    const palworld = state.mods['palworld.steam.game'] ?? [];
    state.mods['palworld.steam.game'] = [...palworld, ...manyInstalledMods()];
    state.games = state.games.map((g) =>
        g.id === 'palworld.steam.game'
            ? { ...g, installedModCount: state.mods[g.id]?.length ?? 0, enabledModCount: state.mods[g.id]?.filter((m) => m.enabled).length ?? 0 }
            : g,
    );
}

/** Download cache (stateful so delete / clear unused are visible). */
const cacheState = {
    archives: [
        { id: 'a1', fileName: 'mod-1313-main-2.0.0.zip', sizeBytes: 4_700_000, gameKey: 'palworld', modId: 1313, fileId: 13133, inUseBy: ['nexus:1313'], modifiedAt: new Date(Date.now() - 4 * 86_400_000).toISOString() },
        { id: 'a2', fileName: 'mod-1520-main-3.0.zip', sizeBytes: 23_400_000, gameKey: 'palworld', modId: 1520, fileId: 15203, inUseBy: ['nexus:1520'], modifiedAt: new Date(Date.now() - 3600_000).toISOString() },
        { id: 'a3', fileName: 'old-unused-mod.zip', sizeBytes: 140_000_000, gameKey: 'palworld', modId: 999, fileId: 9991, inUseBy: [], modifiedAt: new Date(Date.now() - 40 * 86_400_000).toISOString() },
        { id: 'a4', fileName: 'mod-1313-main-1.9.0.zip', sizeBytes: 4_100_000, gameKey: 'palworld', modId: 1313, fileId: 13131, inUseBy: [], modifiedAt: new Date(Date.now() - 30 * 86_400_000).toISOString() },
        { id: 'a5', fileName: 'mod-301-main-1.2.zip', sizeBytes: 88_000_000, gameKey: 'stellar-blade', modId: 301, fileId: 3013, inUseBy: ['nexus:301'], modifiedAt: new Date(Date.now() - 2 * 86_400_000).toISOString() },
    ],
};

if (modes.has('fresh')) {
    state.settings.onboarded = false;
    state.games = [];
    state.mods = {};
    state.settings.activeGameId = null;
    state.nexus = { hasKey: false, account: null, rateLimits: null };
}

function findGame(gameId: string): ManagedGame {
    const game = state.games.find((g) => g.id === gameId);
    if (!game) throw new MockError('GAME_NOT_FOUND', 'That game is not managed by UE Mod Hub.');
    return game;
}

function recount(gameId: string) {
    const mods = state.mods[gameId] ?? [];
    state.games = state.games.map((g) =>
        g.id === gameId ? { ...g, installedModCount: mods.length, enabledModCount: mods.filter((m) => m.enabled).length } : g,
    );
    emit('games.changed', state.games);
    emit('mods.changed', { gameId });
}

const LOADER_NAMES: Record<ModloaderKind, string> = { ue4ss: 'UE4SS', dna: 'DNA' };
const LOADER_VERSIONS: Record<ModloaderKind, string> = { ue4ss: 'v3.0.1', dna: '1.2.0' };

function findLoader(game: ManagedGame, kind: ModloaderKind): ModloaderStatus {
    const status = game.modloaders.find((m) => m.kind === kind);
    if (!status) throw new MockError('UNSUPPORTED', `${game.name} does not support ${LOADER_NAMES[kind]}.`);
    return status;
}

function patchLoader(gameId: string, kind: ModloaderKind, patch: Partial<ModloaderStatus>) {
    state.games = state.games.map((g) => (g.id === gameId ? { ...g, modloaders: g.modloaders.map((m) => (m.kind === kind ? { ...m, ...patch } : m)) } : g));
    emit('games.changed', state.games);
}

function setSettings(next: Settings) {
    state.settings = next;
    emit('settings.changed', state.settings);
}

// ───────────────────────────── jobs ─────────────────────────────

function upsertJob(job: Job) {
    const index = state.jobs.findIndex((j) => j.id === job.id);
    if (index === -1) state.jobs.push(job);
    else state.jobs[index] = job;
    emit('jobs.updated', job);
}

interface JobPlan {
    kind: JobKind;
    title: string;
    gameId: string | null;
    /** Total ms. */
    duration: number;
    fail?: string;
    determinate?: boolean;
    onDone?: () => void;
}

function startJob(plan: JobPlan): { jobId: string } {
    const id = nextId('job');
    const createdAt = new Date().toISOString();
    let job: Job = {
        id,
        kind: plan.kind,
        title: plan.title,
        gameId: plan.gameId,
        state: 'queued',
        progress: null,
        detail: 'Waiting…',
        cancellable: true,
        error: null,
        log: [{ at: createdAt, level: 'info', text: 'Queued' }],
        createdAt,
        finishedAt: null,
    };
    upsertJob(job);
    const started = Date.now() + 400;
    const totalMb = 12 + Math.round(Math.random() * 60);
    const timer = window.setInterval(() => {
        const current = state.jobs.find((j) => j.id === id);
        if (!current || current.state === 'cancelled') {
            window.clearInterval(timer);
            return;
        }
        const elapsed = Date.now() - started;
        if (elapsed < 0) return;
        const fraction = Math.min(1, elapsed / plan.duration);
        const at = new Date().toISOString();
        if (fraction >= 1) {
            window.clearInterval(timer);
            if (plan.fail) {
                job = { ...current, state: 'failed', progress: current.progress, detail: null, cancellable: false, error: { code: 'NETWORK', message: plan.fail }, finishedAt: at, log: [...current.log, { at, level: 'error', text: plan.fail }] };
            } else {
                job = { ...current, state: 'done', progress: 1, detail: null, cancellable: false, finishedAt: at, log: [...current.log, { at, level: 'info', text: 'Finished' }] };
                plan.onDone?.();
            }
            upsertJob(job);
            return;
        }
        const determinate = plan.determinate ?? true;
        const step = fraction < 0.7 ? `Downloading ${(totalMb * (fraction / 0.7)).toFixed(1)} / ${totalMb} MB` : fraction < 0.9 ? 'Extracting archive' : 'Installing files';
        const log = [...current.log];
        if (current.state === 'queued') log.push({ at, level: 'info', text: 'Started' });
        if (fraction > 0.7 && !log.some((l) => l.text.startsWith('Extract'))) log.push({ at, level: 'info', text: 'Extracting archive (14 entries)' });
        if (fraction > 0.8 && !log.some((l) => l.level === 'warn')) log.push({ at, level: 'warn', text: 'Skipped 1 entry: readme.url (unsupported file type)' });
        if (fraction > 0.9 && !log.some((l) => l.text.startsWith('Install'))) log.push({ at, level: 'info', text: 'Installing to Pal/Content/Paks/~mods' });
        job = { ...current, state: 'running', progress: determinate ? fraction : null, detail: step, log: log.slice(-200) };
        upsertJob(job);
    }, 350);
    return { jobId: id };
}

function seedJobs() {
    const at = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
    upsertJob({
        id: 'job-done-1', kind: 'install', title: 'Install Night Sky Overhaul 3.0', gameId: 'palworld.steam.game', state: 'done', progress: 1, detail: null, cancellable: false, error: null,
        log: [{ at: at(6), level: 'info', text: 'Downloaded 23.4 MB' }, { at: at(5), level: 'info', text: 'Installed 4 files' }], createdAt: at(6), finishedAt: at(5),
    });
    upsertJob({
        id: 'job-failed-1', kind: 'download', title: 'Download Quality of Life Pack 5.2.0', gameId: 'palworld.steam.game', state: 'failed', progress: 0.42, detail: null, cancellable: false,
        error: { code: 'NEXUS_PREMIUM_REQUIRED', message: 'Direct downloads need Nexus Mods Premium. Use "Mod Manager Download" on the mod page instead.' },
        log: [{ at: at(3), level: 'info', text: 'Requesting download link' }, { at: at(3), level: 'error', text: 'Nexus refused the download link (403)' }], createdAt: at(3), finishedAt: at(3),
    });
    startJob({ kind: 'download', title: 'Download Better Pal Storage 2.1.0', gameId: 'palworld.steam.game', duration: 45_000 });
}

// ───────────────────────────── logs ─────────────────────────────

function logKey(source: LogSource, gameId?: string) {
    return `${source}:${gameId ?? ''}`;
}

function startWatching(source: LogSource, gameId?: string) {
    const key = logKey(source, gameId);
    if (state.watching.has(key)) return;
    let i = 0;
    const timer = window.setInterval(() => {
        i++;
        const line = source === 'app' ? appLogLine(i) : `[${new Date().toISOString().replace('T', ' ').slice(0, 23)}] ${i % 5 === 0 ? 'Warning: ' : ''}[Lua] tick ${i}`;
        state.logs[source] = `${state.logs[source]}\n${line}`;
        emit('logs.changed', { source, gameId: gameId ?? null });
    }, 2500);
    state.watching.set(key, timer);
}

// ───────────────────────────── handlers ─────────────────────────────

/** Server ids with a remembered password (seeded from the fixture data). */
const savedServerPasswords = new Set(servers().filter((s) => s.hasSavedPassword).map((s) => s.id));

function nexusRequired() {
    if (!state.nexus.hasKey) throw new MockError('NEXUS_NO_KEY', 'Add your Nexus Mods API key in Settings to browse mods.');
}

const handlers: Handlers = {
    'app.getInfo': () => ({ name: 'UE Mod Hub', version: '0.11.0', platform: 'win32', isPackaged: false, systemLocale: navigator.language }),
    'app.window': ({ action }) => {
        if (action === 'toggleMaximize') {
            state.maximized = !state.maximized;
            emit('window.maximized', { maximized: state.maximized });
        } else console.info(`[mock] window ${action}`);
        return { maximized: state.maximized };
    },
    'app.openExternal': ({ url }) => {
        if (!/^(https?:\/\/|steam:\/\/)/i.test(url)) throw new MockError('FORBIDDEN', 'Only web links can be opened.');
        console.info('[mock] openExternal', url);
        window.open(url, '_blank', 'noopener,noreferrer');
    },
    'app.reveal': ({ target }) => console.info('[mock] reveal', target),
    'app.toggleDevtools': () => console.info('[mock] toggle devtools'),
    'app.userCount': () => 1287,

    'settings.get': () => state.settings,
    'settings.update': ({ patch }) => {
        const s = state.settings;
        setSettings({
            ...s,
            ...(patch.locale ? { locale: patch.locale } : null),
            ...(patch.devtools !== undefined ? { devtools: patch.devtools } : null),
            ...(patch.onboarded !== undefined ? { onboarded: patch.onboarded } : null),
            appearance: { ...s.appearance, ...patch.appearance },
            startup: { ...s.startup, ...patch.startup },
            integrations: { ...s.integrations, ...patch.integrations },
            updates: { ...s.updates, ...patch.updates },
        });
        return state.settings;
    },
    'settings.pickCacheDir': () => {
        setSettings({ ...state.settings, cacheDir: 'D:\\ModHubCache' });
        return state.settings;
    },

    'games.catalog': () => CATALOG,
    'games.reloadCatalog': async () => {
        await sleep(400);
        if (modes.has('badconfig')) throw new MockError('INVALID_ARGS', 'games/my-custom-game/game.json: "variants" is required.');
        emit('catalog.changed', CATALOG);
        return CATALOG;
    },
    'games.list': () => state.games,
    'games.detect': async () => {
        await sleep(900);
        return detectedGames(state.games);
    },
    'games.add': ({ path, custom }) => {
        const detected = detectedGames(state.games).find((d) => d.path === path);
        if (!detected && !custom) throw new MockError('GAME_INVALID', 'No supported Unreal Engine game was found in that folder.');
        const gameKey = detected?.gameKey ?? custom!.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
        const platform = detected?.platform ?? 'steam';
        const variant = detected?.variant ?? 'game';
        const id = `${gameKey}.${platform}.${variant}`;
        if (state.games.some((g) => g.id === id)) throw new MockError('ALREADY_INSTALLED', 'That game is already managed.');
        const def = CATALOG.find((c) => c.key === gameKey);
        const loaders = def?.variants[variant]?.modloaders ?? [];
        const game: ManagedGame = {
            id,
            gameKey,
            platform,
            variant,
            name: detected?.name ?? custom!.name,
            nexusSlug: def?.nexusSlug ?? custom?.nexusSlug ?? null,
            custom: !def,
            path,
            valid: true,
            modloaders: loaders.map((spec) => statusFor(spec, state.nexus.account?.isPremium ?? false)),
            installedModCount: 0,
            enabledModCount: 0,
        };
        state.games = [...state.games, game];
        state.mods[id] = [];
        emit('games.changed', state.games);
        if (!state.settings.activeGameId) setSettings({ ...state.settings, activeGameId: id });
        return game;
    },
    'games.pickAndAdd': async () => {
        // The real app opens a folder picker here; a browser can't, so ask for the path instead
        // (prefilled with a detected game that isn't managed yet). Cancel = closed the picker.
        const suggestion = detectedGames(state.games).find((d) => !d.alreadyManaged)?.path ?? '';
        const path = window.prompt('Select the game install folder (dev:web stands in for the folder picker)', suggestion)?.trim();
        if (!path) return null;
        await sleep(300);
        return handlers['games.add']({ path });
    },
    'games.remove': ({ gameId }) => {
        findGame(gameId);
        state.games = state.games.filter((g) => g.id !== gameId);
        delete state.mods[gameId];
        emit('games.changed', state.games);
        if (state.settings.activeGameId === gameId) setSettings({ ...state.settings, activeGameId: state.games[0]?.id ?? null });
    },
    'games.setActive': ({ gameId }) => {
        findGame(gameId);
        setSettings({ ...state.settings, activeGameId: gameId });
    },
    'games.launch': ({ gameId, vanilla }) => {
        const game = findGame(gameId);
        if (!game.valid) throw new MockError('GAME_INVALID', `${game.name} was not found at its install folder.`);
        console.info(`[mock] launching ${game.name}${vanilla ? ' (vanilla)' : ''}`);
    },

    'modloader.install': ({ gameId, kind, nxmToken }) => {
        const game = findGame(gameId);
        const status = findLoader(game, kind);
        if (!nxmToken && status.needsNexusLink) throw new MockError('NEXUS_PREMIUM_REQUIRED', 'Direct downloads need Nexus Mods Premium.');
        // Black Myth's UE4SS has a Nexus source that is not flagged: the direct download is refused.
        if (!nxmToken && game.gameKey === 'black-myth-wukong' && kind === 'ue4ss') {
            throw new MockError('NEXUS_PREMIUM_REQUIRED', 'Nexus Mods refused the download link (403): Premium is required.');
        }
        if (nxmToken) state.pendingNxm = state.pendingNxm.filter((r) => r.token !== nxmToken);
        return startJob({
            kind: 'modloader',
            title: `Install ${LOADER_NAMES[kind]} for ${game.name}`,
            gameId,
            duration: 6000,
            onDone: () => patchLoader(gameId, kind, { state: 'installed', installedVersion: LOADER_VERSIONS[kind], installedFrom: nxmToken ? 'nexus' : 'github', external: false }),
        });
    },
    'modloader.uninstall': ({ gameId, kind }) => {
        const game = findGame(gameId);
        if (findLoader(game, kind).external) throw new MockError('IO', 'The loader files are in use. Close the game and try again.');
        patchLoader(gameId, kind, { state: 'notInstalled', installedVersion: null, installedFrom: null, external: false });
    },
    'modloader.getSettings': ({ gameId }) => {
        const game = findGame(gameId);
        if (game.modloaders.find((m) => m.kind === 'ue4ss')?.state !== 'installed') throw new MockError('NOT_FOUND', 'UE4SS is not installed for this game.');
        return state.ue4ss.get(gameId) ?? clone(UE4SS_SETTINGS);
    },
    'modloader.setSettings': ({ gameId, values }) => {
        const current = state.ue4ss.get(gameId) ?? clone(UE4SS_SETTINGS);
        for (const [key, value] of Object.entries(values)) {
            const [section, name] = key.split('.') as [string, string];
            current[section] = { ...current[section], [name]: typeof value === 'boolean' ? (value ? '1' : '0') : String(value) };
        }
        state.ue4ss.set(gameId, current);
        return current;
    },

    'nexus.state': () => state.nexus,
    'nexus.setApiKey': async ({ key }) => {
        await sleep(700);
        if (/invalid|wrong/i.test(key)) throw new MockError('NEXUS_KEY_INVALID', 'Nexus Mods did not accept that API key.');
        state.nexus = {
            hasKey: true,
            account: { userId: 1, name: 'DemoModder', isPremium: key.toLowerCase().includes('premium'), isSupporter: true, avatarUrl: null },
            rateLimits: { dailyRemaining: 20_000, dailyLimit: 20_000, hourlyRemaining: 500, hourlyLimit: 500 },
        };
        emit('nexus.changed', state.nexus);
        return state.nexus;
    },
    'nexus.clearApiKey': () => {
        state.nexus = { hasKey: false, account: null, rateLimits: null };
        emit('nexus.changed', state.nexus);
        return state.nexus;
    },
    'nexus.feed': ({ gameId, feed }) => {
        nexusRequired();
        const game = findGame(gameId);
        const mods = catalogFor(game.nexusSlug ?? game.gameKey);
        if (modes.has('many') && feed === 'tracked') return mods.slice(0, 120);
        if (feed === 'trending') return [...mods].sort((a, b) => b.endorsements - a.endorsements);
        if (feed === 'latestAdded') return [...mods].reverse();
        if (feed === 'tracked') return mods.slice(0, 2);
        return mods;
    },
    'nexus.mod': ({ gameId, modId }) => {
        nexusRequired();
        const game = findGame(gameId);
        const mod = catalogFor(game.nexusSlug ?? game.gameKey).find((m) => m.modId === modId);
        if (!mod) throw new MockError('MOD_NOT_FOUND', `Mod ${modId} was not found on Nexus Mods.`);
        return mod;
    },
    'nexus.files': ({ modId }) => {
        nexusRequired();
        return nexusFiles(modId);
    },
    'nexus.search': ({ gameId, query, offset = 0 }) => {
        nexusRequired();
        const game = findGame(gameId);
        const q = query.toLowerCase();
        const mods = catalogFor(game.nexusSlug ?? game.gameKey).filter((m) => m.name.toLowerCase().includes(q) || m.summary.toLowerCase().includes(q));
        // Pages of 20, like the real GraphQL search.
        return { mods: mods.slice(offset, offset + 20), total: mods.length };
    },

    'mods.list': ({ gameId }) => {
        findGame(gameId);
        return state.mods[gameId] ?? [];
    },
    'mods.installNexus': ({ gameId, modId, fileId, nxmToken }) => {
        const game = findGame(gameId);
        if (nxmToken) state.pendingNxm = state.pendingNxm.filter((r) => r.token !== nxmToken);
        const source = catalogFor(game.nexusSlug ?? game.gameKey).find((m) => m.modId === modId);
        const name = source?.name ?? `Mod ${modId}`;
        return startJob({
            kind: 'install',
            title: `Install ${name}`,
            gameId,
            duration: 7000,
            onDone: () => {
                const list = (state.mods[gameId] ?? []).filter((m) => m.key !== `nexus:${modId}`);
                const mod: InstalledMod = {
                    key: `nexus:${modId}`, source: 'nexus', name, version: source?.version ?? '1.0', enabled: true, target: 'pakMods', nexus: { modId, fileId },
                    archiveName: `mod-${modId}.zip`, archiveAvailable: true, installedAt: new Date().toISOString(), fileCount: 2, files: [`Pal/Content/Paks/~mods/Mod${modId}_P.pak`],
                    pictureUrl: source?.pictureUrl ?? null, summary: source?.summary ?? null,
                };
                state.mods[gameId] = [...list, mod];
                recount(gameId);
            },
        });
    },
    'mods.pickLocalArchive': async () => {
        await sleep(300);
        return 'C:\\Users\\Demo\\Downloads\\CoolMod-v1.2.zip';
    },
    'mods.previewLocal': ({ archivePath, target }) => ({
        archivePath,
        suggestedName: archivePath.split(/[\\/]/).pop()?.replace(/\.(zip|rar|7z)$/i, '') ?? 'Local mod',
        entries: [
            { path: 'CoolMod/', isDirectory: true, sizeBytes: 0 },
            { path: 'CoolMod/Scripts/', isDirectory: true, sizeBytes: 0 },
            { path: 'CoolMod/Scripts/main.lua', isDirectory: false, sizeBytes: 4_210 },
            { path: 'CoolMod/enabled.txt', isDirectory: false, sizeBytes: 0 },
            { path: 'readme.url', isDirectory: false, sizeBytes: 120 },
        ],
        suggestedTarget: target && target !== 'auto' ? target : 'ue4ssMods',
        skipped: [{ path: 'readme.url', reason: 'Unsupported file type' }],
    }),
    'mods.installLocal': ({ gameId, archivePath, name, target }) => {
        findGame(gameId);
        const label = name ?? archivePath.split(/[\\/]/).pop() ?? 'Local mod';
        return startJob({
            kind: 'install',
            title: `Install ${label}`,
            gameId,
            duration: 3000,
            determinate: false,
            onDone: () => {
                const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'local-mod';
                const mod: InstalledMod = {
                    key: `local:${slug}`, source: 'local', name: label, version: '1.0', enabled: true, target: target && target !== 'auto' ? target : 'ue4ssMods', nexus: null,
                    archiveName: archivePath.split(/[\\/]/).pop() ?? 'archive.zip', archiveAvailable: true, installedAt: new Date().toISOString(), fileCount: 2, files: [`Pal/Binaries/Win64/Mods/${slug}/Scripts/main.lua`],
                    pictureUrl: null, summary: null,
                };
                state.mods[gameId] = [...(state.mods[gameId] ?? []).filter((m) => m.key !== mod.key), mod];
                recount(gameId);
            },
        });
    },
    'mods.uninstall': async ({ gameId, modKey }) => {
        await sleep(400);
        state.mods[gameId] = (state.mods[gameId] ?? []).filter((m) => m.key !== modKey);
        recount(gameId);
    },
    'mods.setEnabled': ({ gameId, modKey, enabled }) => {
        const mod = (state.mods[gameId] ?? []).find((m) => m.key === modKey);
        if (!mod) throw new MockError('MOD_NOT_FOUND', 'That mod is not installed.');
        if (enabled && !mod.archiveAvailable) throw new MockError('ARCHIVE_MISSING', 'The archive for this mod is no longer in the cache, so it cannot be re-enabled. Reinstall it instead.');
        state.mods[gameId] = (state.mods[gameId] ?? []).map((m) => (m.key === modKey ? { ...m, enabled } : m));
        recount(gameId);
    },
    'mods.setAllEnabled': ({ gameId, enabled }) => {
        state.mods[gameId] = (state.mods[gameId] ?? []).map((m) => (m.archiveAvailable || !enabled ? { ...m, enabled } : m));
        recount(gameId);
    },
    'mods.verify': async ({ gameId, modKey }) => {
        await sleep(800);
        return (state.mods[gameId] ?? [])
            .filter((m) => !modKey || m.key === modKey)
            .map((m, i) => ({ modKey: m.key, name: m.name, ok: i !== 1, missing: i === 1 ? [m.files[0] ?? 'unknown'] : [], modified: [] }));
    },
    'mods.repair': ({ gameId, modKey }) => {
        const mod = (state.mods[gameId] ?? []).find((m) => m.key === modKey);
        return startJob({ kind: 'repair', title: `Repair ${mod?.name ?? modKey}`, gameId, duration: 2500 });
    },
    'mods.checkUpdates': async ({ gameId }) => {
        await sleep(600);
        return (state.mods[gameId] ?? [])
            .filter((m) => m.nexus && (m.nexus.modId === 1313 || m.nexus.modId === 1890))
            .map((m) => ({ modKey: m.key, name: m.name, modId: m.nexus!.modId, installedVersion: m.version, installedFileId: m.nexus!.fileId, latestVersion: m.nexus!.modId === 1313 ? '2.1.0' : '5.2.0', latestFileId: m.nexus!.fileId + 1, latestFileName: 'Main File' }));
    },
    'mods.exportList': ({ gameId }) => {
        const game = findGame(gameId);
        const mods = (state.mods[gameId] ?? []).filter((m) => m.nexus).map((m) => ({ modId: m.nexus!.modId, fileId: m.nexus!.fileId, name: m.name, version: m.version }));
        return { json: JSON.stringify({ format: 'ue-mod-hub.modlist', version: 1, gameKey: game.gameKey, mods }, null, 2) };
    },
    'mods.saveListToFile': async () => {
        await sleep(300);
        return true;
    },
    'mods.planList': async ({ gameId, source }) => {
        await sleep(500);
        if (source.kind === 'json') {
            try {
                JSON.parse(source.json);
            } catch {
                throw new MockError('INVALID_ARGS', 'That is not a valid mod list.');
            }
        }
        return {
            planId: nextId('plan'),
            gameId,
            title: source.kind === 'server' ? 'Pal Paradise [PvE] Modded' : 'Imported mod list',
            items: [
                { modId: 1313, fileId: 13133, name: 'Better Pal Storage', version: '2.1.0', action: 'update', blocked: null },
                { modId: 1678, fileId: 16783, name: 'Faster Base Workers', version: '0.9.3', action: 'keep', blocked: null },
                { modId: 1999, fileId: 19993, name: 'Edge Case Mod', version: '0.0.1', action: 'install', blocked: 'Needs Nexus Mods Premium for direct download' },
                { modId: 1520, fileId: 15203, name: 'Night Sky Overhaul', version: '3.0', action: 'remove', blocked: null },
            ],
            canApply: false,
        };
    },
    'mods.applyPlan': () => startJob({ kind: 'modlist', title: 'Apply mod list', gameId: state.settings.activeGameId, duration: 9000 }),
    'mods.cacheList': () => cacheState.archives,
    'mods.cacheDelete': ({ archiveId }) => {
        cacheState.archives = cacheState.archives.filter((a) => a.id !== archiveId);
    },
    'mods.cacheClearUnused': () => {
        const unused = cacheState.archives.filter((a) => a.inUseBy.length === 0);
        cacheState.archives = cacheState.archives.filter((a) => a.inUseBy.length > 0);
        return { freedBytes: unused.reduce((sum, a) => sum + a.sizeBytes, 0) };
    },

    'jobs.list': () => state.jobs,
    'jobs.cancel': ({ jobId }) => {
        const job = state.jobs.find((j) => j.id === jobId);
        if (!job || !job.cancellable) throw new MockError('NOT_FOUND', 'That job can no longer be cancelled.');
        const at = new Date().toISOString();
        upsertJob({ ...job, state: 'cancelled', cancellable: false, detail: null, finishedAt: at, log: [...job.log, { at, level: 'warn', text: 'Cancelled by user' }] });
    },
    'jobs.dismiss': ({ jobId }) => {
        state.jobs = state.jobs.filter((j) => j.id !== jobId);
        emit('jobs.removed', { jobId });
    },

    'nxm.pending': () => state.pendingNxm,
    'nxm.dismiss': ({ token }) => {
        state.pendingNxm = state.pendingNxm.filter((r) => r.token !== token);
    },

    // Mirrors main's servers service: saved passwords, remember/forget, full-game-only joins.
    'servers.list': ({ gameId }) => {
        const game = findGame(gameId);
        if (game.gameKey !== 'palworld') return [];
        return servers().map((s) => ({ ...s, hasSavedPassword: savedServerPasswords.has(s.id) }));
    },
    'servers.join': async ({ gameId, serverId, password, remember }) => {
        await sleep(600);
        const game = findGame(gameId);
        if (game.gameKey !== 'palworld' || game.variant !== 'game') throw new MockError('UNSUPPORTED', 'Servers can only be joined from Palworld (the full game, not the demo or server).');
        const server = servers().find((s) => s.id === serverId);
        if (!server) throw new MockError('NOT_FOUND', 'That server is no longer listed.');
        if (server.hasPassword && !savedServerPasswords.has(serverId) && !password) throw new MockError('INVALID_ARGS', 'This server needs a password.');
        if (remember === true && password) savedServerPasswords.add(serverId);
        if (remember === false) savedServerPasswords.delete(serverId);
        console.info('[mock] joining server', server.name);
    },
    'servers.forgetPassword': ({ serverId }) => {
        savedServerPasswords.delete(serverId);
    },

    'logs.read': ({ source, gameId }) => {
        if (source === 'ue4ss') {
            const game = gameId ? state.games.find((g) => g.id === gameId) : undefined;
            if (!game || game.modloaders.find((m) => m.kind === 'ue4ss')?.state !== 'installed') return { source, exists: false, path: null, text: '', truncated: false };
            return { source, exists: true, path: `${game.path}\\Pal\\Binaries\\Win64\\UE4SS.log`, text: state.logs.ue4ss, truncated: false };
        }
        return { source, exists: true, path: 'C:\\Users\\Demo\\AppData\\Roaming\\UE Mod Hub\\logs\\main.log', text: state.logs.app, truncated: true };
    },
    'logs.watch': ({ source, gameId }) => startWatching(source, gameId),
    'logs.unwatch': ({ source, gameId }) => {
        const key = logKey(source, gameId);
        const timer = state.watching.get(key);
        if (timer) window.clearInterval(timer);
        state.watching.delete(key);
    },

    'updater.state': () => state.updater,
    'updater.check': async () => {
        state.updater = { ...state.updater, phase: 'checking', error: null };
        emit('updater.changed', state.updater);
        await sleep(1200);
        state.updater = { ...state.updater, phase: 'available', availableVersion: '0.12.0' };
        emit('updater.changed', state.updater);
    },
    'updater.install': () => {
        if (state.updater.phase === 'ready') {
            console.info('[mock] quit and install');
            return;
        }
        let progress = 0;
        const timer = window.setInterval(() => {
            progress = Math.min(1, progress + 0.08);
            state.updater = { ...state.updater, phase: progress >= 1 ? 'ready' : 'downloading', progress: progress >= 1 ? null : progress };
            emit('updater.changed', state.updater);
            if (progress >= 1) window.clearInterval(timer);
        }, 300);
    },
};

function emitNxm(gameSlug = 'palworld', modId = 1313) {
    const request: NxmRequest = {
        token: nextId('nxm'),
        gameSlug,
        modId,
        fileId: modId * 10 + 3,
        gameId: state.games.find((g) => g.nexusSlug === gameSlug)?.id ?? null,
        modloaderKind: null,
        receivedAt: new Date().toISOString(),
    };
    state.pendingNxm.push(request);
    emit('nxm.received', request);
}

/** A "Mod manager download" link from a loader's Nexus page. `gameId` defaults to the active game when it supports the loader, else the first that does. */
function emitNxmLoader(kind: ModloaderKind = 'dna', gameId?: string | null) {
    const supports = (g: ManagedGame | undefined) => !!g?.modloaders.some((m) => m.kind === kind);
    const active = state.games.find((g) => g.id === state.settings.activeGameId);
    const target = gameId !== undefined ? gameId : supports(active) ? active!.id : (state.games.find(supports)?.id ?? null);
    const modId = kind === 'dna' ? 1204 : 896;
    const request: NxmRequest = { token: nextId('nxm'), gameSlug: 'site', modId, fileId: modId * 10 + 7, gameId: target, modloaderKind: kind, receivedAt: new Date().toISOString() };
    state.pendingNxm.push(request);
    emit('nxm.received', request);
}

export function installMockApi(): void {
    const latency = modes.has('slow') ? 1500 : 0;
    const api: PreloadApi = {
        invoke: (async (command: CommandName, args?: unknown) => {
            await sleep(latency + 60 + Math.random() * 180);
            const handler = handlers[command] as (a: unknown) => unknown;
            try {
                if (!handler) throw new MockError('INVALID_ARGS', `Unknown command ${command}`);
                return { ok: true, value: clone(await handler(args)) };
            } catch (error) {
                const code = error instanceof MockError ? error.code : 'INTERNAL';
                return { ok: false, error: { code, message: error instanceof Error ? error.message : String(error) } };
            }
        }) as PreloadApi['invoke'],
        on: (event, listener) => {
            const set = listeners.get(event) ?? new Set();
            set.add(listener as (payload: unknown) => void);
            listeners.set(event, set);
            return () => set.delete(listener as (payload: unknown) => void);
        },
        pathForFile: (file) => `C:\\Users\\Demo\\Downloads\\${(file as { name?: string }).name ?? 'archive.zip'}`,
    };
    window.api = api;
    // Sample activity (a running download, a done and a failed job) only on request, so a plain
    // reload starts quiet instead of "downloading" again every time.
    if (modes.has('jobs')) seedJobs();
    if (modes.has('nxm')) window.setTimeout(() => emitNxm(), 3000);
    if (modes.has('nxmloader')) {
        window.setTimeout(() => {
            emitNxmLoader('dna');
            emitNxmLoader('dna', null);
        }, 2000);
    }
    Object.assign(window, {
        umhMock: {
            nxm: emitNxm,
            nxmLoader: emitNxmLoader,
            loaderFail: (kind: ModloaderKind = 'ue4ss') => {
                const game = state.games.find((g) => g.id === state.settings.activeGameId);
                return startJob({ kind: 'modloader', title: `Install ${LOADER_NAMES[kind]} for ${game?.name ?? 'game'}`, gameId: game?.id ?? null, duration: 2500, fail: 'Connection reset by GitHub' });
            },
            job: (fail = false) => startJob({ kind: 'install', title: fail ? 'Install Broken Mod' : 'Install Example Mod', gameId: state.settings.activeGameId, duration: 6000, fail: fail ? 'Archive is corrupt (CRC mismatch)' : undefined }),
            fail: () => startJob({ kind: 'download', title: 'Download Example Mod', gameId: state.settings.activeGameId, duration: 2000, fail: 'Connection reset by Nexus CDN' }),
            update: () => handlers['updater.install'](undefined),
            state,
        },
    });
    console.info('%c[UE Mod Hub] Using the in-memory mock API (dev:web). Try ?mock=fresh, ?mock=nxm or window.umhMock', 'color:#77a3f9');
}
