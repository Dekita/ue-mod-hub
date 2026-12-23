/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/lib/mock-api.ts
* 
* Development-only in-memory implementation of `window.api` for `yarn dev:web` (plain browser).
* Loaded by main.tsx behind `import.meta.env.DEV && !window.api`, so it is never in production.
* 
* URL switches:  ?mock=fresh   start with no managed games (onboarding)
*                ?mock=nxm     receive an nxm:// link a few seconds after start
*                ?mock=nxmcollection  receive an nxm:// link to a Nexus Mods collection a few seconds after start
*                ?mock=premium  the Nexus account is Premium (as it comes it is a free one, which downloads a collection's mods from their pages)
*                ?mock=nxmloader  receive two DNA loader nxm links (one for a game, one matching none)
*                ?mock=nxmfail  the first download from an nxm link fails, so the link comes back to try again (with nxm, nxmloader or nxmconfig)
*                ?mock=slow    add 1.5 s latency to every command
*                ?mock=many    hundreds of installed Palworld mods and a 150+ mod Nexus feed
*                ?mock=badconfig  "Reload Game Configs" fails with a config error
*                ?mock=quiet   start without the sample activity (a running download, a done and a failed job)
*                ?mock=question  a job that stops to ask the user to choose, a few seconds after start
*                ?mock=notice  a job that finishes with notices (files it left alone), a few seconds after start
* Console helpers: window.umhMock.nxm(), .nxmLoader(kind, gameId), .nxmFail(), .loaderFail(), .job(), .fail(), .question(), .notice(), .reset(), .update()
* 
*/
import type { AppEvents, CommandArgs, CommandName, CommandResult, EventName, PreloadApi } from '@shared/contract';
import { checkCommand } from '@shared/command-check';
import { AppError } from '@shared/errors';
import type { ErrorCode } from '@shared/errors';
import { mergeSettingsPatch } from '@shared/settings';
import type { CachedArchive, RequirementStatus, GameConfigDownloads, GameConfigDraft, GameDefinition, CollectionInfo, CollectionLoader, CollectionPlan, CollectionPlanItem, CollectionPlanLoader, CollectionPlanNexus, InstalledMod, Job, JobKind, JobQuestion, JobSubject, LogSource, ManagedGame, ModloaderKind, ModloaderStatus, NexusCollectionRevision, NexusMod, NexusState, NxmRequest, PlanDownloads, Settings, UpdaterState } from '@shared/types';
import { THEME_COLOUR_VARS } from '@shared/theme-colours';
import type { ThemeColourVar } from '@shared/theme-colours';
import {
    CATALOG,
    DEFAULT_SETTINGS,
    UE4SS_SETTINGS,
    appLogLine,
    detectedGames,
    initialAppLog,
    initialGames,
    initialMods,
    initialDnaLog,
    initialUe4ssLog,
    latestFileId,
    manyInstalledMods,
    manyNexusMods,
    nexusFileContents,
    nexusFiles,
    nexusMedia,
    nexusMods,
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

/** Folders a mock config was made for (games.add matches them to it). */
const mockFolderKeys = new Map<string, string>();

/** A collection as the mock keeps it: what it says about itself and its mods, each switched on or off. */
interface MockCollection {
    info: CollectionInfo;
    loaders: CollectionLoader[];
    savedAt: string;
    /** `nexus` null: a mod without a Nexus page, found by its key. */
    mods: { key: string; nexus: { modId: number; fileId: number } | null; name: string; version: string; enabled: boolean }[];
    /** Where a pretend publish put it on Nexus Mods (`mods.publishCollection`). */
    published?: { revision: number; url: string };
    /** The Nexus Mods collection it was installed from. */
    nexus?: { gameSlug: string; slug: string; revision: number };
}

/**
 * Collection previews waiting to be applied, like the app keeps them: `mods.applyPlan` works on the plan's
 * own game and items. `keep`: a collection from a file or pasted text, kept among the game's once applied.
 */
const mockPlans = new Map<string, { plan: CollectionPlan; keep: MockCollection | null }>();

/** The previews waiting for files the user downloads from the mod pages (`mods.watchPlan`), by plan. */
const mockWatches = new Map<string, PlanDownloads>();

/**
 * The one mod per game whose file check finds a file missing (the second in the list at the first
 * check), until it is repaired or installed again.
 */
const brokenMods = new Map<string, string | null>();
const mendMod = (gameId: string, modKey: string) => {
    if (brokenMods.get(gameId) === modKey) brokenMods.set(gameId, null);
};

/** What a running job does when it is cancelled (JobPlan.onCancel), by job id. */
const jobCancels = new Map<string, () => void>();

const listeners = new Map<EventName, Set<(payload: unknown) => void>>();
function emit<E extends EventName>(event: E, payload: AppEvents[E]) {
    for (const listener of listeners.get(event) ?? []) listener(clone(payload));
}

const state = {
    settings: clone(DEFAULT_SETTINGS) as Settings,
    games: initialGames(),
    mods: initialMods(),
    collections: {} as Record<string, MockCollection[]>,
    jobs: [] as Job[],
    nexus: {
        hasKey: true,
        account: { userId: 72870268, name: 'DemoModder', isPremium: modes.has('premium'), isSupporter: true, avatarUrl: null },
        rateLimits: { dailyRemaining: 19_412, dailyLimit: 20_000, hourlyRemaining: 482, hourlyLimit: 500 },
    } as NexusState,
    updater: { phase: 'available', currentVersion: '0.11.0', availableVersion: '0.12.0', progress: null, error: null } as UpdaterState,
    logs: { app: initialAppLog(), ue4ss: initialUe4ssLog(), dna: initialDnaLog() } as Record<LogSource, string>,
    watching: new Map<string, number>(),
    maximized: false,
    pendingNxm: [] as NxmRequest[],
    // Links being downloaded: like the app, they are not listed until the download failed.
    busyNxm: new Set<string>(),
    // `?mock=nxmfail` / umhMock.nxmFail(): the next download from an nxm link fails, once.
    nxmFailNext: modes.has('nxmfail'),
    ue4ss: new Map<string, Record<string, Record<string, string>>>(),
    // `?mock=fresh`: a new install, with no game configs and no games.
    catalog: (modes.has('fresh') ? [] : clone(CATALOG)) as GameDefinition[],
    drafts: new Map<string, GameConfigDraft>(),
};
if (modes.has('fresh')) state.games = [];

// ───────────────────────────── game configs ─────────────────────────────

const MOCK_COLOURS = Object.fromEntries(THEME_COLOUR_VARS.map((name, i) => [name, ['#050a1e', '#b3b6d1', '#0e1433', '#999cc2', '#1c2047', '#131a40', '#464f7c', '#2d3572', '#5a64a3', '#552a3c', '#3d1c29', '#d0a35a'][i]!])) as Record<ThemeColourVar, string>;

/** The editor's view of a mock config: what was saved, or read off its definition. */
function draftOf(def: GameDefinition): GameConfigDraft {
    const saved = state.drafts.get(def.key);
    if (saved) return clone(saved);
    const variant = (['game', 'demo', 'server'] as const).find((v) => def.variants[v]) ?? 'game';
    const platforms = def.variants[variant]?.platforms ?? {};
    const platform = (['steam', 'epic', 'xbox'] as const).find((p) => platforms[p]) ?? 'steam';
    const target = platforms[platform];
    const kinds = (def.variants[variant]?.modloaders ?? []).map((m) => m.kind);
    const hex = (v: string | undefined) => (v && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : null);
    return {
        name: def.name,
        description: def.description ?? '',
        nexusSlug: def.nexusSlug ?? '',
        variant,
        platform,
        projectRoot: target?.projectRoot ?? '',
        exe: target?.exe ?? '',
        steamAppId: target?.appId ?? '',
        launchViaSteam: target?.launchViaStore ?? false,
        loaders: { ue4ss: kinds.includes('ue4ss'), dna: kinds.includes('dna') },
        colours: def.themeVars ? (Object.fromEntries(THEME_COLOUR_VARS.map((n) => [n, hex(def.themeVars?.[n]) ?? MOCK_COLOURS[n]])) as Record<ThemeColourVar, string>) : null,
    };
}

function definitionFromDraft(key: string, draft: GameConfigDraft, previous: GameDefinition | undefined, own: boolean): GameDefinition {
    const ue4ssSpec = { kind: 'ue4ss' as const, required: false, sources: [{ type: 'github' as const, repo: 'UE4SS-RE/RE-UE4SS', tag: 'v3.0.1' }], patches: {}, settings: {} };
    const dnaSpec = { kind: 'dna' as const, required: false, sources: [{ type: 'github' as const, repo: 'dekita/dna-ue' }], patches: {}, settings: {} };
    return {
        key,
        name: draft.name,
        nexusSlug: draft.nexusSlug || null,
        description: draft.description || null,
        source: 'user',
        art: previous?.art ?? { card: null, backgrounds: [] },
        themeVars: draft.colours ? { ...draft.colours } : null,
        variants: {
            ...previous?.variants,
            [draft.variant]: {
                platforms: { [draft.platform]: { appId: draft.steamAppId || null, projectRoot: draft.projectRoot, exe: draft.exe, ...(draft.launchViaSteam && draft.steamAppId ? { launchViaStore: true } : {}) } },
                modloaders: [...(draft.loaders.ue4ss ? [ue4ssSpec] : []), ...(draft.loaders.dna ? [dnaSpec] : [])],
            },
        },
        ...(own || previous?.ownConfig ? { ownConfig: true } : {}),
    };
}

function catalogChanged() {
    emit('catalog.changed', state.catalog);
}

const configNamed = (key: string) => {
    const def = state.catalog.find((d) => d.key === key);
    if (!def) throw new MockError('NOT_FOUND', 'That game config was not found. It may have been deleted.');
    return def;
};

/** The archives the mock "finds": a fake config zip, and one that is not a config. */
/** Configs the mock index lists that the mock catalog does not have. */
const MOCK_INDEX_ONLY = [
    { key: 'lockdown-protocol', name: 'Lockdown Protocol' },
    { key: 'orcs-must-die-deathtrap', name: 'Orcs Must Die! Deathtrap' },
];
const MOCK_CONFIG_ARCHIVE = 'C:\\Users\\Demo\\Downloads\\lockdown-protocol.zip';
/** What the mock config would download and set: a loader from GitHub, one patched file from a direct link, and one UE4SS setting. */
const MOCK_CONFIG_DOWNLOADS: GameConfigDownloads = {
    sources: [{ loader: 'ue4ss', from: 'github.com/UE4SS-RE/RE-UE4SS', direct: false, checked: false }],
    patches: [{ path: 'LockdownProtocol/Binaries/Win64/ue4ss/UE4SS_Signatures/GUObjectArray.lua', from: 'raw.githubusercontent.com/UE4SS-RE/RE-UE4SS', checked: false }],
    settings: [{ loader: 'ue4ss', key: 'General.bUseUObjectArrayCache', value: 'false' }],
    launches: [{ exe: 'LockdownProtocol.exe', storeAppId: null, pathPattern: null }],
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
const day = 86_400_000;
const mockArchive = (id: string, fileName: string, sizeBytes: number, gameKey: string, modId: number | null, fileId: number | null, inUseBy: string[], age: number): CachedArchive => ({
    id, fileName, sizeBytes, gameKey, modId, fileId, kind: 'mod', loader: null, version: null, inUseBy, modifiedAt: new Date(Date.now() - age).toISOString(),
});
const mockLoader = (id: string, fileName: string, sizeBytes: number, gameKey: string, loader: 'ue4ss' | 'dna', version: string, used: boolean, age: number): CachedArchive => ({
    ...mockArchive(id, fileName, sizeBytes, gameKey, null, null, used ? ['loader'] : [], age), kind: 'loader', loader, version,
});
const cacheState = {
    archives: [
        mockArchive('a1', '1313-13131-mod-1313-main-2.0.0.zip', 4_700_000, 'palworld', 1313, 13131, ['nexus:1313'], 4 * day),
        mockArchive('a2', '1520-15203-mod-1520-main-3.0.zip', 23_400_000, 'palworld', 1520, 15203, ['nexus:1520'], 3600_000),
        mockArchive('a3', '999-9991-old-unused-mod.zip', 140_000_000, 'palworld', 999, 9991, [], 40 * day),
        mockArchive('a4', '1313-13130-mod-1313-main-1.9.0.zip', 4_100_000, 'palworld', 1313, 13130, [], 30 * day),
        mockLoader('l1', 'UE4SS_v3.0.1.zip', 5_400_000, 'palworld', 'ue4ss', 'v3.0.1', true, 20 * day),
        mockLoader('l2', 'UE4SS_v2.5.2.zip', 4_900_000, 'palworld', 'ue4ss', 'v2.5.2', false, 90 * day),
        mockArchive('a5', '301-3013-mod-301-main-1.2.zip', 88_000_000, 'stellar-blade', 301, 3013, ['nexus:301'], 2 * day),
        mockLoader('l3', 'DNA-1.2.0-StellarBlade.zip', 2_100_000, 'stellar-blade', 'dna', '1.2.0', true, 6 * day),
        mockLoader('l4', 'DNA-SB-Config.zip', 40_000, 'stellar-blade', 'dna', '1.0', true, 6 * day),
    ],
};

if (modes.has('fresh')) {
    state.settings.onboarded = false;
    state.games = [];
    state.mods = {};
    state.settings.activeGameId = null;
    state.nexus = { hasKey: false, account: null, rateLimits: null };
}

/** Better Pal Storage (1313) lists UE4SS, an installed mod and one that is not installed. */
function mockRequirements(game: ManagedGame, modId: number): RequirementStatus[] {
    if (modId !== 1313 || !game.nexusSlug) return [];
    const has = (id: number) => (state.mods[game.id] ?? []).some((m) => m.enabled && m.nexus?.modId === id);
    const ue4ss = game.modloaders.some((s) => s.kind === 'ue4ss' && s.state === 'installed');
    const page = (id: number) => `https://www.nexusmods.com/${game.nexusSlug}/mods/${id}`;
    return [
        { name: 'RE-UE4SS', notes: 'Use the latest v3', url: 'https://github.com/UE4SS-RE/RE-UE4SS/releases', nexus: null, kind: 'loader', loader: 'ue4ss', installed: ue4ss },
        { name: 'Faster Base Workers', notes: '', url: page(1678), nexus: { game: game.nexusSlug, modId: 1678 }, kind: 'mod', loader: null, installed: has(1678) },
        { name: 'Quality of Life Pack', notes: 'Install this first.', url: page(1890), nexus: { game: game.nexusSlug, modId: 1890 }, kind: 'mod', loader: null, installed: has(1890) },
    ];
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

// ───────────────────────────── collections ─────────────────────────────

/** The game's mods as they are now, as a collection. */
function collectionOfNow(gameId: string, info: CollectionInfo): MockCollection {
    const game = findGame(gameId);
    return {
        info,
        loaders: game.modloaders.filter((m) => m.state === 'installed').map((m) => ({ kind: m.kind, version: m.installedVersion })),
        savedAt: new Date().toISOString(),
        // Only what is switched on: a mod that is off is not part of a collection.
        mods: (state.mods[gameId] ?? []).filter((m) => m.enabled).map((m) => ({ key: m.key, nexus: m.nexus, name: m.name, version: m.version, enabled: true })),
    };
}

/** Two collections to start with: the mods as they are, and one with a mod that is not installed (its switch opens the preview). */
function seedCollections() {
    const gameId = 'palworld.steam.game';
    if (!state.games.some((g) => g.id === gameId)) return;
    const now = collectionOfNow(gameId, { name: 'Everyday', description: 'What I play with most days.', author: 'DemoModder', version: '1.0' });
    const coop: MockCollection = {
        ...now,
        info: { name: 'Co-op Night', description: 'For the Friday server.\nBring snacks.', author: 'PalFriend', version: '2.3' },
        savedAt: new Date(Date.now() - 6 * 86_400_000).toISOString(),
        mods: [
            ...now.mods.map((m, i) => ({ ...m, enabled: i % 2 === 0 })),
            { key: 'nexus:2024', nexus: { modId: 2024, fileId: 20241 }, name: 'Shared Map Markers', version: '1.4.0', enabled: true },
        ],
    };
    state.collections[gameId] = [now, coop];
}

/**
 * What applying a collection would do to the game's mods, like the app works it out: listed mods are
 * kept, installed or (another file of the page) updated, each ends switched as the collection has it,
 * and every other installed mod is switched off. `follow`: a collection saved here never changes a
 * mod's version.
 */
function planOf(gameId: string, collection: MockCollection, follow: boolean, optional: ReadonlySet<string> = new Set()): CollectionPlan {
    const game = findGame(gameId);
    const installed = state.mods[gameId] ?? [];
    const claimed = new Set<string>();
    const items: CollectionPlanItem[] = [];
    for (const entry of collection.mods) {
        const mod = installed.find((m) => m.key === entry.key);
        const sameFile = mod && (!entry.nexus || mod.nexus?.fileId === entry.nexus.fileId);
        claimed.add(entry.key);
        if (mod && (sameFile || follow)) {
            items.push({ nexus: mod.nexus, modKey: mod.key, name: mod.name, version: mod.version, action: 'keep', enabled: entry.enabled, switch: mod.enabled === entry.enabled ? null : entry.enabled ? 'on' : 'off', blocked: null });
        } else if (!entry.nexus) {
            if (entry.enabled) items.push({ nexus: null, modKey: entry.key, name: entry.name, version: null, action: 'missing', enabled: true, switch: null, blocked: null });
        } else if (mod || entry.enabled || !follow) {
            // Like a free account: a file that is not in the download cache needs Premium, or the user's own download from
            // the mod's page. That is the mock's "Edge Case Mod", and every mod of a collection from Nexus Mods.
            const manual = !state.nexus.account?.isPremium && (entry.nexus.modId === 1999 || collection.nexus !== undefined);
            const blocked = manual ? 'Needs Nexus Mods Premium, or download it with "Mod manager download" on the mod page' : null;
            items.push({
                nexus: entry.nexus, modKey: entry.key, name: entry.name, version: entry.version || null, action: mod ? 'update' : 'install', enabled: entry.enabled,
                switch: mod ? (mod.enabled === entry.enabled ? null : entry.enabled ? 'on' : 'off') : entry.enabled ? null : 'off', blocked,
                ...(manual ? { manual: true } : {}),
                ...(optional.has(`${entry.nexus.modId}:${entry.nexus.fileId}`) ? { optional: true } : {}),
            });
        }
    }
    for (const mod of installed) {
        if (claimed.has(mod.key)) continue;
        items.push({ nexus: mod.nexus, modKey: mod.key, name: mod.name, version: mod.version, action: 'unlisted', enabled: false, switch: mod.enabled ? 'off' : null, blocked: null });
    }
    const loaders: CollectionPlanLoader[] = collection.loaders.map((loader) => {
        const status = game.modloaders.find((m) => m.kind === loader.kind);
        const base = { kind: loader.kind, version: loader.version, installedVersion: status?.installedVersion ?? null };
        if (status?.state === 'installed') return { ...base, state: loader.version && status.installedVersion && loader.version !== status.installedVersion ? 'different' : 'same' };
        if (!status) return { ...base, state: 'unsupported' };
        return { ...base, state: status.needsNexusLink ? 'needsLink' : 'install' };
    });
    return {
        planId: nextId('plan'),
        gameId,
        title: collection.info.name,
        info: collection.info,
        loaders,
        items,
        canApply: !items.some((i) => (i.action === 'install' || i.action === 'update') && i.blocked !== null),
    };
}

const planNeedsPreview = (plan: CollectionPlan): boolean => plan.items.some((i) => i.action === 'install' || i.action === 'update') || plan.loaders.some((l) => l.state === 'install');

/** Turns the plan's mods on and off (and, when asked, removes the unlisted Nexus mods). Returns how many were switched. */
function applySwitches(plan: CollectionPlan, removeUnlisted: boolean): { switchedOn: number; switchedOff: number } {
    const wanted = new Map(plan.items.filter((i) => i.action !== 'missing' && !((i.action === 'install' || i.action === 'update') && i.blocked !== null)).map((i) => [i.modKey, i]));
    let switchedOn = 0;
    let switchedOff = 0;
    state.mods[plan.gameId] = (state.mods[plan.gameId] ?? []).flatMap((m) => {
        const item = wanted.get(m.key);
        if (!item) return [m];
        if (removeUnlisted && item.action === 'unlisted' && item.nexus) return [];
        if (item.enabled === m.enabled) return [m];
        if (item.enabled) switchedOn++;
        else switchedOff++;
        return [{ ...m, enabled: item.enabled, parked: !item.enabled }];
    });
    recount(plan.gameId);
    return { switchedOn, switchedOff };
}

/** The collection as the app shows it in a list. */
function summaryOf(gameId: string, collection: MockCollection): CommandResult<'mods.collections'>[number] {
    const plan = planOf(gameId, collection, true);
    const installed = state.mods[gameId] ?? [];
    return {
        info: collection.info,
        loaders: collection.loaders,
        savedAt: collection.savedAt,
        modCount: collection.mods.length,
        enabledCount: collection.mods.filter((m) => m.enabled).length,
        localCount: collection.mods.filter((m) => !m.nexus).length,
        shareCount: collection.mods.filter((m) => m.nexus).length,
        active: installed.length > 0 && plan.items.every((i) => i.switch === null && (i.action === 'keep' || i.action === 'unlisted')),
        published: collection.published ?? null,
        ...(collection.nexus ? { nexus: collection.nexus } : {}),
    };
}

const collectionsOf = (gameId: string): CommandResult<'mods.collections'> =>
    [...(state.collections[gameId] ?? [])].sort((a, b) => a.info.name.localeCompare(b.info.name)).map((c) => summaryOf(gameId, c));

function findCollection(gameId: string, name: string): MockCollection {
    const found = (state.collections[gameId] ?? []).find((c) => c.info.name.toLowerCase() === name.trim().toLowerCase());
    if (!found) throw new MockError('NOT_FOUND', 'That collection was not found.');
    return found;
}

/** The collection as the text of a collection file: its Nexus mods, each on or off. */
function collectionFileOf(gameId: string, collection: MockCollection): string {
    const mods = collection.mods.flatMap((m) => (m.nexus ? [{ modId: m.nexus.modId, fileId: m.nexus.fileId, name: m.name, version: m.version, enabled: m.enabled }] : []));
    if (mods.length === 0) throw new MockError('INVALID_ARGS', 'This collection has no mods from Nexus Mods to share.');
    return `${JSON.stringify({ format: 'ue-mod-hub.collection', version: 1, gameKey: findGame(gameId).gameKey, info: collection.info, loaders: collection.loaders, mods }, null, 2)}\n`;
}

/** What "Open File" loads in the mock: a friend's collection with an update, a mod switched off, a blocked mod and another loader version. */
function sampleCollection(): MockCollection {
    return {
        info: { name: 'Friends Server Pack', description: 'Everything our server runs.\nQuality of Life Pack is in but switched off: turn it on if you like it.', author: 'PalFriend', version: '2.3' },
        loaders: [{ kind: 'ue4ss', version: 'v3.0.0' }],
        savedAt: new Date().toISOString(),
        mods: [
            { key: 'nexus:1313', nexus: { modId: 1313, fileId: 13133 }, name: 'Better Pal Storage', version: '2.1.0', enabled: true },
            { key: 'nexus:1678', nexus: { modId: 1678, fileId: latestFileIdOfInstalled(1678) }, name: 'Faster Base Workers', version: '0.9.3', enabled: false },
            { key: 'nexus:1999', nexus: { modId: 1999, fileId: 19993 }, name: 'Edge Case Mod', version: '0.0.1', enabled: true },
            { key: 'nexus:1777', nexus: { modId: 1777, fileId: latestFileIdOfInstalled(1777) }, name: 'No Stamina Drain While Gliding', version: '1.0.1', enabled: true },
        ],
    };
}

/** The file of a mod as it is installed in any mock game (so the sample collection keeps it), else a made-up one. */
function latestFileIdOfInstalled(modId: number): number {
    for (const mods of Object.values(state.mods)) {
        const found = mods.find((m) => m.nexus?.modId === modId);
        if (found?.nexus) return found.nexus.fileId;
    }
    return modId * 10 + 1;
}

/** A pasted collection file as the mock's collection; anything else that is JSON loads the sample. */
function collectionFromText(json: string): MockCollection {
    let value: unknown;
    try {
        value = JSON.parse(json);
    } catch {
        throw new MockError('INVALID_ARGS', 'The collection is not valid JSON');
    }
    const file = value as { format?: string; info?: Partial<CollectionInfo>; loaders?: CollectionLoader[]; mods?: { modId: number; fileId: number; name?: string; version?: string; enabled?: boolean }[] };
    if (file?.format !== 'ue-mod-hub.collection' || !Array.isArray(file.mods) || !file.info?.name) return sampleCollection();
    return {
        info: { name: file.info.name, description: file.info.description ?? '', author: file.info.author ?? '', version: file.info.version ?? '' },
        loaders: file.loaders ?? [],
        savedAt: new Date().toISOString(),
        mods: file.mods.map((m) => ({ key: `nexus:${m.modId}`, nexus: { modId: m.modId, fileId: m.fileId }, name: m.name ?? `Mod ${m.modId}`, version: m.version ?? '', enabled: m.enabled !== false })),
    };
}

/** Keeps a collection from outside among the game's, under a name of its own when the name is taken by another. */
function keepCollection(gameId: string, collection: MockCollection) {
    const list = state.collections[gameId] ?? [];
    // Like the app: a newer revision of a Nexus Mods collection takes the place of the one kept before.
    const earlier = collection.nexus ? list.find((c) => c.nexus?.slug === collection.nexus?.slug) : undefined;
    if (earlier) {
        state.collections[gameId] = list.map((c) => (c === earlier ? { ...collection, info: { ...collection.info, name: c.info.name } } : c));
        return;
    }
    const same = (c: MockCollection) => JSON.stringify(c.mods) === JSON.stringify(collection.mods);
    let name = collection.info.name;
    for (let n = 2; list.some((c) => c.info.name.toLowerCase() === name.toLowerCase()); n++) {
        if (list.some((c) => c.info.name.toLowerCase() === name.toLowerCase() && same(c))) return;
        name = `${collection.info.name} (${n})`;
    }
    state.collections[gameId] = [...list, { ...collection, info: { ...collection.info, name } }];
}

// ───────────────────────── collections on Nexus Mods ─────────────────────────

const MOCK_COLLECTION_NAMES = ['Starter Pack', 'Quality Of Life Essentials', 'Cozy Base Builders', 'Hardcore Survival', 'Photo Mode Favourites', 'Server Admin Kit', 'After Dark'];

/** The collections "on Nexus Mods" for a game: made from its mods, a few each (many more with ?mock=many). The last is adult. */
function mockNexusCollections(gameSlug: string): NexusCollectionRevision[] {
    const mods = catalogFor(gameSlug);
    const count = modes.has('many') ? 64 : MOCK_COLLECTION_NAMES.length;
    return Array.from({ length: count }, (_, i) => {
        const base = MOCK_COLLECTION_NAMES[i % MOCK_COLLECTION_NAMES.length] ?? 'Collection';
        const name = i < MOCK_COLLECTION_NAMES.length ? base : `${base} ${Math.floor(i / MOCK_COLLECTION_NAMES.length) + 1}`;
        const adult = i % MOCK_COLLECTION_NAMES.length === MOCK_COLLECTION_NAMES.length - 1;
        const listed = mods.filter((m) => !m.adult || adult).filter((_, at) => (at + i) % 3 !== 2).slice(0, 4 + (i % 5));
        const revision = 1 + (i % 4);
        const slug = `mock${i + 1}`;
        const picture = mods[i % Math.max(1, mods.length)];
        const files = listed.map((m, at) => ({ modId: m.modId, fileId: m.modId * 10 + 3, name: m.name, version: m.version, sizeBytes: (3 + ((m.modId + at) % 40)) * 1_048_576, optional: at > 1 && at % 3 === 2, adult: m.adult }));
        return {
            collection: {
                slug, gameSlug, name, summary: `${listed.length} mods that go well together: ${listed.slice(0, 3).map((m) => m.name).join(', ')} and friends.`, author: ['PalFriend', 'DekitaRPG', 'ModCurator'][i % 3] ?? 'PalFriend',
                category: ['Gameplay', 'Visuals', 'Utilities'][i % 3] ?? null, endorsements: 4200 - i * 61, downloads: 96_000 - i * 1337,
                tileUrl: picture?.pictureUrl ?? null, thumbnailUrl: picture?.thumbnailUrl ?? picture?.pictureUrl ?? null, revision, modCount: files.length, sizeBytes: files.reduce((sum, f) => sum + f.sizeBytes, 0),
                updatedAt: new Date(Date.now() - ((i * 7) % 50) * 86_400_000).toISOString(), adult, url: `https://www.nexusmods.com/games/${gameSlug}/collections/${slug}`,
            },
            revision,
            latestRevision: revision,
            mods: files,
            // The first one also lists what the app cannot bring in.
            external: i === 0 ? [{ name: 'RE-UE4SS experimental build', url: 'https://github.com/UE4SS-RE/RE-UE4SS/releases', optional: false }] : [],
            deletedFiles: i === 0 ? 1 : 0,
            otherGames: [],
        };
    });
}

/** One revision as Nexus has it; like Nexus, an adult collection only with a key, and only revisions that exist. */
function mockNexusRevision(gameSlug: string, slug: string, revision: number | null): NexusCollectionRevision {
    const found = mockNexusCollections(gameSlug).find((c) => c.collection.slug === slug);
    if (!found || (found.collection.adult && !state.nexus.hasKey) || (revision !== null && (revision < 1 || revision > found.revision))) {
        throw new MockError('NOT_FOUND', 'Nexus Mods has no such collection or revision. It may have been removed, or it is marked as adult content, which needs your Nexus Mods account.');
    }
    if (revision === null || revision === found.revision) return found;
    // An earlier revision: one mod fewer.
    const mods = found.mods.slice(0, -1);
    return { ...found, revision, mods, collection: { ...found.collection, revision, modCount: mods.length, url: `${found.collection.url}/revisions/${revision}` } };
}

/** A revision as the mock's kind of collection, with its optional files and what the preview says is not carried over. */
function collectionFromRevision(found: NexusCollectionRevision): { collection: MockCollection; optional: Set<string>; nexus: CollectionPlanNexus } {
    const about = found.collection;
    const origin = { gameSlug: about.gameSlug, slug: about.slug, revision: found.revision };
    return {
        collection: {
            info: { name: about.name, description: about.summary, author: about.author, version: `revision ${found.revision}` },
            loaders: [],
            savedAt: new Date().toISOString(),
            mods: found.mods.map((m) => ({ key: `nexus:${m.modId}`, nexus: { modId: m.modId, fileId: m.fileId }, name: m.name, version: m.version, enabled: true })),
            nexus: origin,
        },
        optional: new Set(found.mods.filter((m) => m.optional).map((m) => `${m.modId}:${m.fileId}`)),
        nexus: { ...origin, url: about.url, adult: about.adult, latestRevision: found.latestRevision, external: found.external, deletedFiles: found.deletedFiles, otherGames: found.otherGames },
    };
}

/**
 * The user pressed Open Files Page for a file a watched preview waits for: the link "comes back" a moment later
 * and the file is downloaded as a job, with no prompt. False for any other link (it opens in the browser).
 */
function mockManualDownload(url: string): boolean {
    const match = /^https:\/\/www\.nexusmods\.com\/[a-z0-9_-]+\/mods\/(\d+)\?tab=files&file_id=(\d+)&nmm=1$/.exec(url);
    if (!match) return false;
    const [modId, fileId] = [Number(match[1]), Number(match[2])];
    for (const [planId, watch] of mockWatches) {
        const file = watch.files.find((f) => f.modId === modId && f.fileId === fileId && f.state === 'waiting');
        const stored = mockPlans.get(planId);
        if (!file || !stored) continue;
        const item = stored.plan.items.find((i) => i.nexus?.modId === modId && i.nexus.fileId === fileId);
        const set = (next: PlanDownloads['files'][number]['state']) => {
            if (mockWatches.get(planId) !== watch) return;
            file.state = next;
            emit('mods.planDownloads', watch);
        };
        window.setTimeout(() => {
            set('downloading');
            startJob({
                kind: 'download', subject: { kind: 'nexusFile', gameId: stored.plan.gameId, modId, fileId }, title: `Download ${item?.name ?? `mod ${modId}`}`, gameId: stored.plan.gameId, duration: 2500,
                onDone: () => {
                    if (item) Object.assign(item, { blocked: null, manual: false });
                    stored.plan.canApply = !stored.plan.items.some((i) => (i.action === 'install' || i.action === 'update') && i.blocked !== null);
                    set('ready');
                },
                onCancel: () => set('waiting'),
            });
        }, 1200);
        return true;
    }
    return false;
}

// ───────────────────────────── jobs ─────────────────────────────

function upsertJob(job: Job) {
    const index = state.jobs.findIndex((j) => j.id === job.id);
    if (index === -1) state.jobs.push(job);
    else state.jobs[index] = job;
    emit('jobs.updated', job);
}

/** How often a mock job reports. */
const JOB_TICK_MS = 350;

interface JobPlan {
    kind: JobKind;
    title: string;
    gameId: string | null;
    /** What the real app says the job works on (Job.subject). */
    subject?: JobSubject;
    /** Total ms. */
    duration: number;
    fail?: string;
    determinate?: boolean;
    onDone?: () => void;
    /** Runs when the job failed (`fail`). */
    onFail?: () => void;
    /** Runs when the user cancelled the job (`jobs.cancel`). */
    onCancel?: () => void;
    /** Asked half way through: the job waits until `jobs.answer` (or a cancel). */
    question?: Omit<JobQuestion, 'id'>;
    /** What the finished job tells the user (Job.notices). */
    notices?: string[];
}

function startJob(plan: JobPlan): { jobId: string } {
    const id = nextId('job');
    const createdAt = new Date().toISOString();
    let job: Job = {
        id,
        kind: plan.kind,
        title: plan.title,
        gameId: plan.gameId,
        subject: plan.subject ?? null,
        state: 'running',
        progress: null,
        detail: 'Waiting…',
        cancellable: true,
        error: null,
        log: [{ at: createdAt, level: 'info', text: 'Started' }],
        notices: [],
        question: null,
        createdAt,
        finishedAt: null,
    };
    upsertJob(job);
    if (plan.onCancel) jobCancels.set(id, plan.onCancel);
    let started = Date.now() + 400;
    let asked = false;
    const totalMb = 12 + Math.round(Math.random() * 60);
    const timer = window.setInterval(() => {
        const current = state.jobs.find((j) => j.id === id);
        if (!current || current.state === 'cancelled') {
            window.clearInterval(timer);
            return;
        }
        // Waiting for the user's choice: the job's clock stands still until it is answered.
        if (current.question) {
            started += JOB_TICK_MS;
            return;
        }
        const elapsed = Date.now() - started;
        if (elapsed < 0) return;
        const fraction = Math.min(1, elapsed / plan.duration);
        const at = new Date().toISOString();
        if (plan.question && !asked && fraction >= 0.5) {
            asked = true;
            job = { ...current, question: { ...plan.question, id: nextId('question') }, detail: 'Waiting for your choice', log: [...current.log, { at, level: 'info', text: `Asked: ${plan.question.title}` }] };
            upsertJob(job);
            return;
        }
        if (fraction >= 1) {
            window.clearInterval(timer);
            if (plan.fail) {
                job = { ...current, state: 'failed', progress: current.progress, detail: null, cancellable: false, error: { code: 'NETWORK', message: plan.fail }, finishedAt: at, log: [...current.log, { at, level: 'error', text: plan.fail }] };
                plan.onFail?.();
            } else {
                job = { ...current, state: 'done', progress: 1, detail: null, cancellable: false, finishedAt: at, notices: plan.notices ?? [], log: [...current.log, { at, level: 'info', text: 'Finished' }] };
                plan.onDone?.();
            }
            upsertJob(job);
            return;
        }
        const determinate = plan.determinate ?? true;
        const step = fraction < 0.7 ? `Downloading ${(totalMb * (fraction / 0.7)).toFixed(1)} / ${totalMb} MB` : fraction < 0.9 ? 'Extracting archive' : 'Installing files';
        const log = [...current.log];
        if (fraction > 0.7 && !log.some((l) => l.text.startsWith('Extract'))) log.push({ at, level: 'info', text: 'Extracting archive (14 entries)' });
        if (fraction > 0.8 && !log.some((l) => l.level === 'warn')) log.push({ at, level: 'warn', text: 'Skipped 1 entry: readme.url (unsupported file type)' });
        if (fraction > 0.9 && !log.some((l) => l.text.startsWith('Install'))) log.push({ at, level: 'info', text: 'Installing to Pal/Content/Paks/~mods' });
        job = { ...current, state: 'running', progress: determinate ? fraction : null, detail: step, log: log.slice(-200) };
        upsertJob(job);
    }, JOB_TICK_MS);
    return { jobId: id };
}

function seedJobs() {
    const at = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
    upsertJob({
        id: 'job-done-1', kind: 'install', subject: { kind: 'nexusFile', gameId: 'palworld.steam.game', modId: 1520, fileId: latestFileId(1520) }, title: 'Install Night Sky Overhaul 3.0', gameId: 'palworld.steam.game', state: 'done', progress: 1, detail: null, cancellable: false, error: null,
        log: [{ at: at(6), level: 'info', text: 'Downloaded 23.4 MB' }, { at: at(5), level: 'info', text: 'Installed 4 files' }], notices: [], question: null, createdAt: at(6), finishedAt: at(5),
    });
    upsertJob({
        id: 'job-failed-1', kind: 'download', subject: { kind: 'nexusFile', gameId: 'palworld.steam.game', modId: 1890, fileId: latestFileId(1890) }, title: 'Download Quality of Life Pack 5.2.0', gameId: 'palworld.steam.game', state: 'failed', progress: 0.42, detail: null, cancellable: false,
        error: { code: 'NEXUS_PREMIUM_REQUIRED', message: 'Direct downloads need Nexus Mods Premium. Use "Mod Manager Download" on the mod page instead.' },
        log: [{ at: at(3), level: 'info', text: 'Requesting download link' }, { at: at(3), level: 'error', text: 'Nexus refused the download link (403)' }], notices: [], question: null, createdAt: at(3), finishedAt: at(3),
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
        // A mod's files page a collection preview waits for: the mock plays the "Mod Manager Download" press and the link coming back.
        if (mockManualDownload(url)) return;
        window.open(url, '_blank', 'noopener,noreferrer');
    },
    'app.reveal': ({ target }) => console.info('[mock] reveal', target),
    'app.toggleDevtools': () => console.info('[mock] toggle devtools'),
    'app.userCount': () => 1287,

    'settings.get': () => state.settings,
    'settings.update': ({ patch }) => {
        setSettings(mergeSettingsPatch(state.settings, patch));
        return state.settings;
    },
    'settings.pickCacheDir': () => {
        setSettings({ ...state.settings, cacheDir: 'D:\\ModHubCache' });
        return state.settings;
    },

    'games.catalog': () => state.catalog,
    'games.reloadCatalog': async () => {
        await sleep(400);
        if (modes.has('badconfig')) throw new MockError('INVALID_ARGS', 'games/my-custom-game/game.json: "variants" is required.');
        catalogChanged();
        return state.catalog;
    },
    'games.list': () => state.games,

    'gameConfigs.pickFolder': async () => {
        await sleep(300);
        const path = 'D:\\SteamLibrary\\steamapps\\common\\Lockdown Protocol';
        return {
            path,
            draft: { name: 'Lockdown Protocol', description: '', nexusSlug: '', variant: 'game' as const, platform: 'steam' as const, projectRoot: 'LockdownProtocol', exe: 'LockdownProtocol', steamAppId: '', launchViaSteam: false, loaders: { ue4ss: true, dna: false }, colours: null },
        };
    },
    'gameConfigs.get': ({ key }) => {
        const def = configNamed(key);
        return { key, draft: draftOf(def), art: def.art, ownConfig: def.ownConfig ?? false, usedBy: state.games.filter((g) => g.gameKey === key).map((g) => g.id) };
    },
    'gameConfigs.save': async ({ key, draft, addPath }) => {
        await sleep(250);
        const target = key ?? (draft.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'game');
        const previous = state.catalog.find((d) => d.key === target);
        if (key === null && previous) throw new MockError('INVALID_ARGS', 'A game config with that name already exists.');
        state.drafts.set(target, clone(draft));
        const def = definitionFromDraft(target, draft, previous, key === null);
        state.catalog = [...state.catalog.filter((d) => d.key !== target), def].sort((a, b) => a.name.localeCompare(b.name));
        state.games = state.games.map((g) => (g.gameKey === target ? { ...g, name: def.name, nexusSlug: def.nexusSlug } : g));
        catalogChanged();
        emit('games.changed', state.games);
        if (addPath) {
            mockFolderKeys.set(addPath, target);
            await handlers['games.add']({ path: addPath });
        }
        return target;
    },
    'gameConfigs.pickImage': async ({ key }) => {
        await sleep(200);
        return configNamed(key).art;
    },
    'gameConfigs.removeImage': ({ key, fileName }) => {
        const def = configNamed(key);
        const art = { card: def.art.card && !def.art.card.includes(fileName) ? def.art.card : fileName.startsWith('card') ? null : def.art.card, backgrounds: def.art.backgrounds.filter((url) => !url.includes(fileName)) };
        state.catalog = state.catalog.map((d) => (d.key === key ? { ...d, art } : d));
        catalogChanged();
        return art;
    },
    'gameConfigs.pickArchive': async () => {
        await sleep(300);
        return { path: MOCK_CONFIG_ARCHIVE, key: 'lockdown-protocol', name: 'Lockdown Protocol', exists: state.catalog.some((d) => d.key === 'lockdown-protocol'), installedName: state.catalog.find((d) => d.key === 'lockdown-protocol')?.name ?? null, downloads: MOCK_CONFIG_DOWNLOADS };
    },
    // What a dropped archive is, from its name here (the app looks inside: game.json, UE4SS.dll, DNA/DNA.dll).
    'gameConfigs.archiveKind': ({ path }) => {
        const name = (path.split(/[\\/]/).pop() ?? '').toLowerCase();
        if (name.includes('ue4ss')) return { kind: 'loader', loader: 'ue4ss', part: false };
        if (name.startsWith('dna') && /config|profile/.test(name)) return { kind: 'loader', loader: 'dna', part: true };
        if (name.startsWith('dna')) return { kind: 'loader', loader: 'dna', part: false };
        return /config|game/.test(name) ? { kind: 'config' } : { kind: 'mod' };
    },
    'gameConfigs.inspectArchive': async ({ path }) => {
        await sleep(300);
        if (!/config|lockdown/i.test(path)) throw new MockError('INVALID_ARGS', 'This archive has no game.json, so it is not a game config.');
        return { path, key: 'lockdown-protocol', name: 'Lockdown Protocol', exists: state.catalog.some((d) => d.key === 'lockdown-protocol'), installedName: state.catalog.find((d) => d.key === 'lockdown-protocol')?.name ?? null, downloads: MOCK_CONFIG_DOWNLOADS };
    },
    'gameConfigs.importArchive': async ({ path, replace }) => {
        await sleep(500);
        const exists = state.catalog.some((d) => d.key === 'lockdown-protocol');
        if (exists && !replace) throw new MockError('INVALID_ARGS', 'A config for Lockdown Protocol is already installed.');
        const def = CATALOG.find((d) => d.key === 'lockdown-protocol') ?? definitionFromDraft('lockdown-protocol', { name: 'Lockdown Protocol', description: '', nexusSlug: 'lockdownprotocol', variant: 'game', platform: 'steam', projectRoot: 'LockdownProtocol', exe: 'LockdownProtocol', steamAppId: '2780980', launchViaSteam: false, loaders: { ue4ss: true, dna: false }, colours: null }, undefined, false);
        state.drafts.delete('lockdown-protocol');
        state.catalog = [...state.catalog.filter((d) => d.key !== 'lockdown-protocol'), { ...def, ownConfig: undefined }].sort((a, b) => a.name.localeCompare(b.name));
        catalogChanged();
        return { path, key: 'lockdown-protocol', name: 'Lockdown Protocol', exists: true, downloads: MOCK_CONFIG_DOWNLOADS };
    },
    'gameConfigs.export': async ({ key }) => {
        await sleep(300);
        if (!configNamed(key).ownConfig) throw new MockError('INVALID_ARGS', 'Only game configs you made in the app can be exported.');
        return `C:\\Users\\Demo\\Documents\\${key}.zip`;
    },
    // The index: the shipped mock configs, Lockdown Protocol on Nexus Mods and Orcs Must Die! Deathtrap only on GitHub.
    'gameConfigs.available': async () => {
        await sleep(200);
        return [...CATALOG.filter((d) => d.key !== 'my-custom-game'), ...MOCK_INDEX_ONLY].map((d) => ({
            key: d.key,
            name: d.name,
            installed: state.catalog.some((c) => c.key === d.key),
            nexusUrl: d.key === 'lockdown-protocol' ? 'https://www.nexusmods.com/lockdownprotocol/mods/12' : null,
            github: d.key !== 'lockdown-protocol',
            picture: null,
        }));
    },
    'gameConfigs.getAvailable': async ({ key }) => {
        await sleep(500);
        const name = [...CATALOG, ...MOCK_INDEX_ONLY].find((d) => d.key === key)?.name;
        if (!name) throw new MockError('NOT_FOUND', 'That game config is not in the list of available configs.');
        if (key === 'lockdown-protocol' && !state.nexus.account?.isPremium) return { kind: 'opened', url: 'https://www.nexusmods.com/lockdownprotocol/mods/12?tab=files' };
        const installed = state.catalog.find((d) => d.key === key);
        return { kind: 'archive', info: { path: `C:\\Temp\\game-config-${key}.zip`, key, name, exists: installed !== undefined, installedName: installed?.name ?? null, downloads: MOCK_CONFIG_DOWNLOADS } };
    },
    'gameConfigs.installAvailable': async ({ key, replace }) => {
        if (key === 'lockdown-protocol') return handlers['gameConfigs.importArchive']({ path: MOCK_CONFIG_ARCHIVE, replace });
        await sleep(400);
        const installed = state.catalog.find((d) => d.key === key);
        if (installed && !replace) throw new MockError('INVALID_ARGS', `A config for ${installed.name} is already installed.`);
        const def =
            CATALOG.find((d) => d.key === key) ??
            definitionFromDraft(key, { name: 'Orcs Must Die! Deathtrap', description: '', nexusSlug: 'orcsmustdiedeathtrap', variant: 'game', platform: 'steam', projectRoot: 'OMD', exe: 'OMD', steamAppId: '2780120', launchViaSteam: false, loaders: { ue4ss: true, dna: false }, colours: null }, undefined, false);
        state.catalog = [...state.catalog.filter((d) => d.key !== key), { ...def, ownConfig: undefined }].sort((a, b) => a.name.localeCompare(b.name));
        catalogChanged();
        return { path: `C:\\Temp\\game-config-${key}.zip`, key, name: def.name, exists: true, downloads: MOCK_CONFIG_DOWNLOADS };
    },
    'gameConfigs.discardAvailable': () => undefined,
    'gameConfigs.remove': ({ key }) => {
        configNamed(key);
        if (state.games.some((g) => g.gameKey === key)) throw new MockError('INVALID_ARGS', 'A managed game still uses this config. Stop managing it first.');
        state.catalog = state.catalog.filter((d) => d.key !== key);
        state.drafts.delete(key);
        catalogChanged();
    },
    'games.detect': async () => {
        await sleep(900);
        return detectedGames(state.games);
    },
    'games.add': ({ path }) => {
        const detected = detectedGames(state.games).find((d) => d.path === path && state.catalog.some((c) => c.key === d.gameKey));
        const made = [...state.drafts.entries()].find(([, d]) => d.projectRoot && path.toLowerCase().endsWith(d.name.toLowerCase().replace(/[^a-z0-9]+/g, '')));
        const configKey = detected?.gameKey ?? mockFolderKeys.get(path) ?? made?.[0];
        if (!configKey) throw new MockError('GAME_INVALID', 'None of your game configs matches this folder. Pick the folder that contains the game exe, or add a config for the game first.');
        const gameKey = configKey;
        const platform = detected?.platform ?? 'steam';
        const variant = detected?.variant ?? 'game';
        const id = `${gameKey}.${platform}.${variant}`;
        if (state.games.some((g) => g.id === id)) throw new MockError('ALREADY_INSTALLED', 'That game is already managed.');
        const def = state.catalog.find((c) => c.key === gameKey);
        const loaders = def?.variants[variant]?.modloaders ?? [];
        const game: ManagedGame = {
            id,
            gameKey,
            platform,
            variant,
            name: def?.name ?? detected?.name ?? gameKey,
            nexusSlug: def?.nexusSlug ?? null,
            custom: def?.ownConfig ?? false,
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
        return startJob(withNxmLink(nxmToken, {
            kind: 'modloader',
            subject: { kind: 'modloader', gameId, loader: kind, part: null },
            title: `Install ${LOADER_NAMES[kind]} for ${game.name}`,
            gameId,
            duration: 6000,
            // Like the app: an install fetches the newest release (see modloader.checkUpdates below).
            onDone: () => patchLoader(gameId, kind, { state: 'installed', installedVersion: kind === 'ue4ss' ? 'v3.0.2' : LOADER_VERSIONS[kind], installedFrom: nxmToken ? 'nexus' : 'github', external: false }),
        }));
    },
    'modloader.installFile': ({ gameId, kind, archivePath, part }) => {
        const game = findGame(gameId);
        findLoader(game, kind);
        const name = archivePath.split(/[\\/]/).pop() ?? '';
        const version = /v?\d+(?:\.\d+)+/i.exec(name)?.[0] ?? 'local';
        return startJob({
            kind: 'modloader',
            subject: { kind: 'modloader', gameId, loader: kind, part: part ?? null },
            title: `Install ${part ? 'a part of ' : ''}${LOADER_NAMES[kind]} from ${name} for ${game.name}`,
            gameId,
            duration: 3000,
            onDone: () => (part ? undefined : patchLoader(gameId, kind, { state: 'installed', installedVersion: version, installedFrom: 'file', external: false })),
        });
    },
    // A newer UE4SS than the mock installs; DNA is current.
    'modloader.checkUpdates': async ({ gameId }) => {
        await sleep(400);
        const game = findGame(gameId);
        const latest: Record<ModloaderKind, string> = { ue4ss: 'v3.0.2', dna: '1.2.0' };
        return game.modloaders
            .filter((s) => s.state === 'installed' && !s.external)
            .map((s) => {
                const installed = s.installedVersion;
                const state: 'update' | 'current' = installed !== latest[s.kind] && s.installedFrom !== 'file' ? 'update' : 'current';
                return { kind: s.kind, part: null, name: LOADER_NAMES[s.kind], installedVersion: installed, latestVersion: latest[s.kind], state, needsNexusLink: false, nexusUrl: null, error: null };
            });
    },
    'mods.requirements': async ({ gameId, modId }) => {
        await sleep(300);
        return mockRequirements(findGame(gameId), modId);
    },
    'mods.missingRequirements': async ({ gameId }) => {
        await sleep(300);
        const game = findGame(gameId);
        return (state.mods[gameId] ?? [])
            .filter((m) => m.enabled && m.nexus)
            .map((m) => ({ modKey: m.key, name: m.name, modId: m.nexus?.modId ?? 0, missing: mockRequirements(game, m.nexus?.modId ?? 0).filter((r) => r.installed === false) }))
            .filter((m) => m.missing.length > 0);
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
    'nexus.tracked': ({ gameId }) => {
        nexusRequired();
        const game = findGame(gameId);
        const mods = catalogFor(game.nexusSlug ?? game.gameKey);
        return modes.has('many') ? mods.slice(0, 120) : mods.slice(0, 2);
    },
    // Like API v3: no key needed, adult mods only with one, cursor pages of 20.
    'nexus.browse': ({ gameId, query, sort, period, cursor }) => {
        const game = findGame(gameId);
        const words = (query ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean);
        const since = period === 'all' ? 0 : Date.now() - Number(period) * 86_400_000;
        const stamp = (m: NexusMod) => Date.parse((sort === 'updated' ? m.updatedAt : m.createdAt) ?? '') || 0;
        const key: Record<typeof sort, (m: NexusMod) => number> = {
            endorsements: (m) => m.endorsements,
            downloads: (m) => m.downloads,
            new: (m) => Date.parse(m.createdAt ?? '') || 0,
            updated: (m) => Date.parse(m.updatedAt ?? '') || 0,
        };
        const mods = catalogFor(game.nexusSlug ?? game.gameKey)
            .filter((m) => (state.nexus.hasKey || !m.adult) && stamp(m) >= since)
            .filter((m) => words.join('').length < 2 || words.every((w) => m.name.toLowerCase().includes(w)))
            .sort((a, b) => key[sort](b) - key[sort](a));
        const offset = cursor ? Number(cursor) || 0 : 0;
        const page = mods.slice(offset, offset + 20);
        return { mods: page, total: mods.length, nextCursor: offset + 20 < mods.length ? String(offset + 20) : null };
    },
    // Like the public API: no key needed, adult collections only with one, pages of 20 by offset.
    'nexus.collections': ({ gameId, query, sort, offset = 0 }) => {
        const game = findGame(gameId);
        const words = (query ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean);
        const key = { endorsements: (c: NexusCollectionRevision) => c.collection.endorsements, downloads: (c: NexusCollectionRevision) => c.collection.downloads, updated: (c: NexusCollectionRevision) => Date.parse(c.collection.updatedAt ?? '') || 0 }[sort];
        const found = mockNexusCollections(game.nexusSlug ?? game.gameKey)
            .filter((c) => state.nexus.hasKey || !c.collection.adult)
            .filter((c) => words.join('').length < 2 || words.every((w) => `${c.collection.name} ${c.collection.summary}`.toLowerCase().includes(w)))
            .sort((a, b) => key(b) - key(a));
        return { collections: found.slice(offset, offset + 20).map((c) => c.collection), total: found.length, nextOffset: offset + 20 < found.length ? offset + 20 : null };
    },
    'nexus.collection': async ({ gameSlug, slug, revision }) => {
        await sleep(300);
        return mockNexusRevision(gameSlug, slug, revision);
    },
    'nexus.media': ({ gameId, modId }) => {
        const game = findGame(gameId);
        const mod = catalogFor(game.nexusSlug ?? game.gameKey).find((m) => m.modId === modId);
        // Like Nexus: adult mods are withheld from requests without a key.
        if (mod?.adult && !state.nexus.hasKey) return { gallery: [], tags: [], category: null, details: null };
        return nexusMedia(mod);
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
    'nexus.fileContents': ({ modId, fileId }) => {
        nexusRequired();
        return nexusFileContents(modId, fileId);
    },

    'mods.list': ({ gameId }) => {
        findGame(gameId);
        return state.mods[gameId] ?? [];
    },
    'mods.installNexus': ({ gameId, modId, fileId, nxmToken, alongside, replaces }) => {
        const game = findGame(gameId);
        const source = catalogFor(game.nexusSlug ?? game.gameKey).find((m) => m.modId === modId);
        const name = source?.name ?? `Mod ${modId}`;
        return startJob(withNxmLink(nxmToken, {
            kind: 'install',
            subject: { kind: 'nexusFile', gameId, modId, fileId },
            title: `Install ${name}`,
            gameId,
            duration: 7000,
            onDone: () => {
                // Same rule as the app: the same file or a same-named upload replaces itself, add-ons and
                // "alongside" files get their own key, anything else replaces the main file.
                const all = state.mods[gameId] ?? [];
                const files = nexusFiles(modId);
                const file = files.find((f) => f.fileId === fileId);
                const nameOf = (id: number | undefined) => files.find((f) => f.fileId === id)?.name.toLowerCase() ?? '';
                const ofMod = all.filter((m) => m.nexus?.modId === modId);
                const main = `nexus:${modId}`;
                const existing = ofMod.find((m) => m.nexus?.fileId === fileId) ?? ofMod.find((m) => file && nameOf(m.nexus?.fileId) === file.name.toLowerCase());
                const addOn = file?.category === 'optional' || file?.category === 'miscellaneous' || (alongside && all.some((m) => m.key === main));
                const replaced = replaces ? ofMod.find((m) => m.key === replaces) : undefined;
                const key = replaced?.key ?? existing?.key ?? (addOn ? `nexus:${modId}:${fileId}` : main);
                const list = all.filter((m) => m.key !== key);
                const mod: InstalledMod = {
                    key, source: 'nexus', name: key === main || !file ? name : `${name}: ${file.name}`, version: source?.version ?? '1.0', enabled: true, target: 'pakMods', nexus: { modId, fileId },
                    archiveName: `mod-${modId}.zip`, archiveAvailable: true, installedAt: new Date().toISOString(), fileCount: 2, gameBuild: null, files: [`Pal/Content/Paks/~mods/Mod${modId}_P.pak`],
                    pictureUrl: source?.pictureUrl ?? null, summary: source?.summary ?? null,
                };
                state.mods[gameId] = [...list, mod];
                mendMod(gameId, key);
                recount(gameId);
            },
        }));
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
        placed: [
            { path: 'CoolMod/Scripts/main.lua', dest: 'Pal/Binaries/Win64/Mods/CoolMod/Scripts/main.lua', rule: 'builtin:ue4ss-mod' },
            { path: 'CoolMod/enabled.txt', dest: 'Pal/Binaries/Win64/Mods/CoolMod/enabled.txt', rule: 'builtin:ue4ss-mod' },
        ],
        needs: [{ id: 'ue4ss', kind: 'loader' as const, name: 'UE4SS', installed: false, nexus: null }],
        managed: /bundled/i.test(archivePath)
            ? [
                  { dest: 'Pal/Binaries/Win64/dwmapi.dll', owner: 'UE4SS', loader: 'ue4ss' as const },
                  { dest: 'Pal/Binaries/Win64/ue4ss/UE4SS.dll', owner: 'UE4SS', loader: 'ue4ss' as const },
                  { dest: 'Pal/Binaries/Win64/Mods/shared/Types.lua', owner: 'Better Pal Storage', loader: null },
              ]
            : [],
    }),
    'mods.installLocal': ({ gameId, archivePath, name, target }) => {
        findGame(gameId);
        const label = name ?? archivePath.split(/[\\/]/).pop() ?? 'Local mod';
        const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'local-mod';
        return startJob({
            kind: 'install',
            // Like the app: the job names the mod it installs, by the key it will have.
            subject: { kind: 'mod', gameId, modKey: `local:${slug}` },
            title: `Install ${label}`,
            gameId,
            duration: 3000,
            determinate: false,
            onDone: () => {
                const mod: InstalledMod = {
                    key: `local:${slug}`, source: 'local', name: label, version: '1.0', enabled: true, target: target && target !== 'auto' ? target : 'ue4ssMods', nexus: null,
                    archiveName: archivePath.split(/[\\/]/).pop() ?? 'archive.zip', archiveAvailable: true, installedAt: new Date().toISOString(), fileCount: 2, gameBuild: null, files: [`Pal/Binaries/Win64/Mods/${slug}/Scripts/main.lua`],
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
        if (enabled && !mod.archiveAvailable && !mod.parked) throw new MockError('ARCHIVE_MISSING', 'The archive for this mod is no longer in the cache, so it cannot be re-enabled. Reinstall it instead.');
        // Like the app: switching off keeps (parks) the files, so it can come back on without the archive.
        state.mods[gameId] = (state.mods[gameId] ?? []).map((m) => (m.key === modKey ? { ...m, enabled, parked: !enabled } : m));
        recount(gameId);
    },
    'mods.setAllEnabled': ({ gameId, enabled }) => {
        state.mods[gameId] = (state.mods[gameId] ?? []).map((m) => (m.archiveAvailable || m.parked || !enabled ? { ...m, enabled, parked: !enabled } : m));
        recount(gameId);
    },
    'mods.collections': ({ gameId }) => collectionsOf(gameId),
    'mods.saveCollection': ({ gameId, info }) => {
        const name = info.name.replace(/\s+/g, ' ').trim();
        if (!name) throw new MockError('INVALID_ARGS', 'The collection needs a name.');
        const others = (state.collections[gameId] ?? []).filter((c) => c.info.name.toLowerCase() !== name.toLowerCase());
        state.collections[gameId] = [...others, collectionOfNow(gameId, { name, description: info.description?.trim() ?? '', author: info.author?.trim() ?? '', version: info.version?.trim() ?? '' })];
        return collectionsOf(gameId);
    },
    'mods.updateCollection': ({ gameId, name }) => {
        const target = findCollection(gameId, name);
        state.collections[gameId] = (state.collections[gameId] ?? []).map((c) => (c === target ? { ...collectionOfNow(gameId, c.info), ...(c.published ? { published: c.published } : {}) } : c));
        return collectionsOf(gameId);
    },
    'mods.deleteCollection': ({ gameId, name }) => {
        const target = findCollection(gameId, name);
        state.collections[gameId] = (state.collections[gameId] ?? []).filter((c) => c !== target);
        return collectionsOf(gameId);
    },
    // Like the app: switched at once when every mod it switches on is installed, else the plan to preview.
    'mods.switchCollection': async ({ gameId, name }) => {
        await sleep(600);
        const plan = planOf(gameId, findCollection(gameId, name), true);
        if (planNeedsPreview(plan)) {
            mockPlans.set(plan.planId, { plan, keep: null });
            return { plan };
        }
        const { switchedOn, switchedOff } = applySwitches(plan, false);
        return { switched: { switchedOn, switchedOff, failed: [], missing: plan.items.filter((i) => i.action === 'missing').length, error: null } };
    },
    'mods.verify': async ({ gameId, modKey }) => {
        await sleep(800);
        const mods = state.mods[gameId] ?? [];
        if (!brokenMods.has(gameId)) brokenMods.set(gameId, mods[1]?.key ?? null);
        const broken = brokenMods.get(gameId);
        return mods
            .filter((m) => !modKey || m.key === modKey)
            .map((m) => ({ modKey: m.key, name: m.name, ok: m.key !== broken, missing: m.key === broken ? [m.files[0] ?? 'unknown'] : [], modified: [] }));
    },
    'mods.repair': ({ gameId, modKey }) => {
        const mod = (state.mods[gameId] ?? []).find((m) => m.key === modKey);
        return startJob({
            kind: 'repair',
            subject: { kind: 'mod', gameId, modKey },
            title: `Repair ${mod?.name ?? modKey}`,
            gameId,
            duration: 2500,
            // Like the app: the mod's files are installed again from the cache, and the list says so.
            onDone: () => {
                mendMod(gameId, modKey);
                state.mods[gameId] = (state.mods[gameId] ?? []).map((m) => (m.key === modKey ? { ...m, installedAt: new Date().toISOString() } : m));
                recount(gameId);
            },
        });
    },
    'mods.checkUpdates': async ({ gameId }) => {
        await sleep(600);
        return (state.mods[gameId] ?? [])
            .filter((m) => m.nexus && (m.nexus.modId === 1313 || m.nexus.modId === 1890))
            .map((m) => ({ modKey: m.key, name: m.name, modId: m.nexus!.modId, installedVersion: m.version, installedFileId: m.nexus!.fileId, latestVersion: m.nexus!.modId === 1313 ? '2.1.0' : '5.2.0', latestFileId: latestFileId(m.nexus!.modId), latestFileName: 'Main File' }));
    },
    'mods.exportCollection': ({ gameId, name }) => ({ json: collectionFileOf(gameId, findCollection(gameId, name)) }),
    'mods.publishPreview': async ({ gameId, name }) => {
        await sleep(400);
        const collection = findCollection(gameId, name);
        const account = state.nexus.account;
        if (!state.nexus.hasKey || !account) throw new AppError('NEXUS_NO_KEY', 'Add your Nexus Mods API key in Settings first.');
        if (!collection.info.description.trim()) throw new AppError('INVALID_ARGS', 'Give the collection a description before publishing it: save it again with one.');
        const mods = collection.mods.filter((m) => m.nexus);
        if (mods.length === 0) throw new AppError('INVALID_ARGS', 'This collection has no mods from Nexus Mods to publish.');
        return {
            name: collection.info.name,
            account: account.name,
            modCount: mods.filter((m) => m.enabled).length,
            offCount: mods.filter((m) => !m.enabled).length,
            localCount: collection.mods.length - mods.length,
            unknownCount: 0,
            gone: [],
            // Pretend one mod of a bigger collection is marked adult, so the dialog's warning can be seen.
            adult: mods.length > 3,
            published: collection.published ?? null,
        };
    },
    // Nothing leaves the page: a pretend job, and a pretend page on Nexus Mods at the end.
    'mods.publishCollection': ({ gameId, name }) => {
        const collection = findCollection(gameId, name);
        const revision = (collection.published?.revision ?? 0) + 1;
        const url = collection.published?.url ?? `https://www.nexusmods.com/games/${findGame(gameId).nexusSlug ?? 'palworld'}/collections/mock${nextId('c')}`;
        return startJob({
            kind: 'publish',
            subject: { kind: 'collection', gameId, name: collection.info.name },
            title: `Publish collection: ${collection.info.name}`,
            gameId,
            duration: 5000,
            notices: [`Revision ${revision} of "${collection.info.name}" is on Nexus Mods as a draft. Finish and publish it on the site: ${url}`],
            onDone: () => {
                collection.published = { revision, url };
            },
        });
    },
    'mods.saveCollectionToFile': async ({ gameId, name }) => {
        await sleep(300);
        console.info('[mock] saved collection file', collectionFileOf(gameId, findCollection(gameId, name)));
        return true;
    },
    // Pasted text that is a collection file is planned as it is; "Open File" (and any other JSON) loads the sample.
    'mods.planCollection': async ({ gameId, source }) => {
        await sleep(500);
        if (source.kind === 'nexus') {
            const game = findGame(gameId);
            const found = collectionFromRevision(mockNexusRevision(game.nexusSlug ?? game.gameKey, source.slug, source.revision));
            const plan: CollectionPlan = { ...planOf(gameId, found.collection, false, found.optional), nexus: found.nexus };
            mockPlans.set(plan.planId, { plan, keep: found.collection });
            return plan;
        }
        const collection = source.kind === 'json' ? collectionFromText(source.json) : sampleCollection();
        const plan = planOf(gameId, collection, false);
        mockPlans.set(plan.planId, { plan, keep: collection });
        return plan;
    },
    // Like the app: the plan's own game (not the active one), once, and the job names the files it installs.
    'mods.applyPlan': ({ planId, removeUnlisted, skipBlocked, skipOptional }) => {
        const stored = mockPlans.get(planId);
        if (!stored) throw new MockError('NOT_FOUND', 'This collection preview has expired. Load the collection again.');
        // Like the app: optional mods that were left out are neither installed nor kept as part of the collection.
        const left = skipOptional ? stored.plan.items.filter((i) => i.optional && (i.action === 'install' || i.action === 'update')) : [];
        const items = stored.plan.items.filter((i) => !left.includes(i));
        const plan: CollectionPlan = { ...stored.plan, items, canApply: !items.some((i) => (i.action === 'install' || i.action === 'update') && i.blocked !== null) };
        const keep = stored.keep && left.length > 0 ? { ...stored.keep, mods: stored.keep.mods.filter((m) => !left.some((i) => i.modKey === m.key)) } : stored.keep;
        if (!plan.canApply && !skipBlocked) throw new MockError('INVALID_ARGS', 'Some mods in this collection cannot be downloaded. Apply the rest anyway, or fix the blocked ones first.');
        mockPlans.delete(planId);
        mockWatches.delete(planId);
        const gameId = plan.gameId;
        const work = plan.items.filter((i) => (i.action === 'install' || i.action === 'update') && i.blocked === null);
        const files = work.flatMap((i) => (i.nexus ? [i.nexus] : []));
        if (keep) keepCollection(gameId, keep);
        return startJob({
            kind: 'modlist',
            subject: { kind: 'modList', gameId, files },
            title: `Apply collection: ${plan.title}`,
            gameId,
            duration: work.length > 0 || plan.loaders.some((l) => l.state === 'install') ? 9000 : 1500,
            // Like the app: a missing loader first, then the mods, then every listed mod on or off, then the removal.
            onDone: () => {
                for (const loader of plan.loaders) {
                    if (loader.state === 'install') patchLoader(gameId, loader.kind, { state: 'installed', installedVersion: LOADER_VERSIONS[loader.kind], installedFrom: 'github', external: false });
                }
                const game = findGame(gameId);
                for (const item of work) {
                    if (!item.nexus) continue;
                    const source = catalogFor(game.nexusSlug ?? game.gameKey).find((m) => m.modId === item.nexus?.modId);
                    const mod: InstalledMod = {
                        key: item.modKey, source: 'nexus', name: item.name, version: item.version ?? source?.version ?? '1.0', enabled: true, target: 'pakMods', nexus: item.nexus,
                        archiveName: `mod-${item.nexus.modId}.zip`, archiveAvailable: true, installedAt: new Date().toISOString(), fileCount: 2, gameBuild: null, files: [`Pal/Content/Paks/~mods/Mod${item.nexus.modId}_P.pak`],
                        pictureUrl: source?.pictureUrl ?? null, summary: source?.summary ?? null,
                    };
                    state.mods[gameId] = [...(state.mods[gameId] ?? []).filter((m) => m.key !== mod.key), mod];
                }
                applySwitches(plan, removeUnlisted);
            },
        });
    },
    'mods.watchPlan': ({ planId }) => {
        const stored = mockPlans.get(planId);
        if (!stored) throw new MockError('NOT_FOUND', 'This collection preview has expired. Load the collection again.');
        const watch = mockWatches.get(planId) ?? { planId, files: stored.plan.items.flatMap((i) => (i.manual && i.blocked !== null && i.nexus ? [{ ...i.nexus, state: 'waiting' as const }] : [])) };
        mockWatches.set(planId, watch);
        return watch;
    },
    'mods.unwatchPlan': ({ planId }) => {
        mockWatches.delete(planId);
    },
    'mods.cacheList': () => cacheState.archives,
    'mods.cacheDelete': ({ archiveId }) => {
        cacheState.archives = cacheState.archives.filter((a) => a.id !== archiveId);
    },
    'mods.cacheClearUnused': (args) => {
        const clear = (a: CachedArchive) => a.inUseBy.length === 0 && (!args?.gameKey || a.gameKey === args.gameKey);
        const unused = cacheState.archives.filter(clear);
        cacheState.archives = cacheState.archives.filter((a) => !clear(a));
        return { freedBytes: unused.reduce((sum, a) => sum + a.sizeBytes, 0) };
    },

    'jobs.list': () => state.jobs,
    'jobs.cancel': ({ jobId }) => {
        const job = state.jobs.find((j) => j.id === jobId);
        if (!job || !job.cancellable) throw new MockError('NOT_FOUND', 'That job can no longer be cancelled.');
        const at = new Date().toISOString();
        upsertJob({ ...job, state: 'cancelled', cancellable: false, detail: null, finishedAt: at, log: [...job.log, { at, level: 'warn', text: 'Cancelled by user' }] });
        jobCancels.get(jobId)?.();
        jobCancels.delete(jobId);
    },
    'jobs.answer': ({ jobId, questionId, choice }) => {
        const job = state.jobs.find((j) => j.id === jobId);
        // Like the app: an answer to a question that is no longer the open one, or one it did not offer, is ignored.
        if (!job?.question || job.question.id !== questionId || !job.question.choices.some((c) => c.id === choice)) return;
        const at = new Date().toISOString();
        upsertJob({ ...job, question: null, detail: null, log: [...job.log, { at, level: 'info', text: `Chose: ${choice}` }] });
    },
    'jobs.dismiss': ({ jobId }) => {
        state.jobs = state.jobs.filter((j) => j.id !== jobId);
        emit('jobs.removed', { jobId });
    },

    'nxm.pending': () => state.pendingNxm.filter((r) => !state.busyNxm.has(r.token)),
    'nxm.dismiss': ({ token }) => {
        state.pendingNxm = state.pendingNxm.filter((r) => r.token !== token);
    },
    'nxm.inspectGameConfig': async ({ token }) => {
        if (!state.pendingNxm.some((r) => r.token === token)) throw new MockError('NOT_FOUND', 'This download link has expired. Use "Mod manager download" on Nexus Mods again.');
        // The download failed: the link is kept, so asking again tries again.
        if (state.nxmFailNext) {
            state.nxmFailNext = false;
            await sleep(600);
            throw new MockError('NETWORK', 'Connection reset by Nexus CDN');
        }
        return handlers['gameConfigs.inspectArchive']({ path: MOCK_CONFIG_ARCHIVE });
    },
    'nxm.installGameConfig': async ({ token, replace }) => {
        if (!state.pendingNxm.some((r) => r.token === token)) throw new MockError('NOT_FOUND', 'This download link has expired. Use "Mod manager download" on Nexus Mods again.');
        state.pendingNxm = state.pendingNxm.filter((r) => r.token !== token);
        return handlers['gameConfigs.importArchive']({ path: MOCK_CONFIG_ARCHIVE, replace });
    },
    'nxm.discardGameConfig': ({ token }) => {
        state.pendingNxm = state.pendingNxm.filter((r) => r.token !== token);
    },

    'logs.read': ({ source, gameId }) => {
        if (source === 'dna') {
            const game = gameId ? state.games.find((g) => g.id === gameId) : undefined;
            if (!game || game.modloaders.find((m) => m.kind === 'dna')?.state !== 'installed') return { source, exists: false, path: null, text: '', truncated: false };
            return { source, exists: true, path: `${game.path}\\SB\\DNA\\Saved\\DNA.log`, text: state.logs.dna, truncated: false };
        }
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

/**
 * A job that downloads with an nxm link, like the app: the link is not listed while the job runs, is
 * gone once it is done, and is listed and announced again when it failed.
 */
function withNxmLink(token: string | undefined, plan: JobPlan): JobPlan {
    if (!token) return plan;
    const request = state.pendingNxm.find((r) => r.token === token);
    if (!request) throw new MockError('NOT_FOUND', 'This download link has expired. Use "Mod manager download" on Nexus Mods again.');
    state.busyNxm.add(token);
    const fails = state.nxmFailNext;
    state.nxmFailNext = false;
    return {
        ...plan,
        ...(fails ? { fail: 'Connection reset by Nexus CDN', duration: 2500 } : {}),
        onDone: () => {
            state.pendingNxm = state.pendingNxm.filter((r) => r.token !== token);
            state.busyNxm.delete(token);
            plan.onDone?.();
        },
        onFail: () => {
            state.busyNxm.delete(token);
            if (state.pendingNxm.includes(request)) emit('nxm.received', request);
        },
        // Stopped by the user: they do not want the download, so the link is not offered again.
        onCancel: () => {
            state.pendingNxm = state.pendingNxm.filter((r) => r.token !== token);
            state.busyNxm.delete(token);
        },
    };
}

/** Stores a link and announces it, like the app: a newer link for the same file replaces an older one. */
function receiveNxm(request: NxmRequest) {
    const same = (r: NxmRequest) => r.gameSlug === request.gameSlug && r.modId === request.modId && r.fileId === request.fileId;
    for (const old of state.pendingNxm.filter(same)) state.busyNxm.delete(old.token);
    state.pendingNxm = [...state.pendingNxm.filter((r) => !same(r)), request];
    emit('nxm.received', request);
}

/** A link to a collection on Nexus Mods (`?mock=nxmcollection`): no key, and no file. */
function emitNxmCollection(gameSlug = 'palworld', slug = 'mock1', revision: number | null = null) {
    const request: NxmRequest = { token: nextId('nxm'), gameSlug, modId: 0, fileId: 0, gameId: state.games.find((g) => g.nexusSlug === gameSlug)?.id ?? null, modloaderKind: null, collection: { slug, revision }, receivedAt: new Date().toISOString() };
    state.pendingNxm.push(request);
    emit('nxm.received', request);
}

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
    receiveNxm(request);
}

/** A job that stops half way to ask which of two mods keeps the files both install (`?mock=question`). */
function startAskingJob() {
    return startJob({
        kind: 'install',
        title: 'Install Example Mod',
        gameId: state.settings.activeGameId,
        duration: 5000,
        question: {
            title: 'Two mods install the same files',
            body: 'Example Mod and Better Pal Storage both install these files. Which one should keep them?',
            details: ['Pal/Content/Paks/~mods/Shared_P.pak', 'Pal/Binaries/Win64/Mods/Shared/Scripts/main.lua'],
            choices: [
                { id: 'replace', label: 'Use Example Mod', detail: 'Its files replace the ones installed now.' },
                { id: 'keep', label: 'Keep Better Pal Storage', detail: 'Example Mod installs without these files.' },
            ],
            defaultChoice: 'replace',
        },
    });
}

/** A job that finishes with notices about files it left alone (`?mock=notice`). */
function startNoticeJob() {
    return startJob({
        kind: 'install',
        title: 'Install Example Mod',
        gameId: state.settings.activeGameId,
        duration: 2500,
        notices: ['Left alone 2 files you changed: Pal/Config/Example.ini, Pal/Config/Keys.ini', 'Skipped 1 entry: readme.url (unsupported file type)'],
    });
}

/** A "Mod manager download" link from a loader's Nexus page. `gameId` defaults to the active game when it supports the loader, else the first that does. */
function emitNxmLoader(kind: ModloaderKind = 'dna', gameId?: string | null) {
    const supports = (g: ManagedGame | undefined) => !!g?.modloaders.some((m) => m.kind === kind);
    const active = state.games.find((g) => g.id === state.settings.activeGameId);
    const target = gameId !== undefined ? gameId : supports(active) ? active!.id : (state.games.find(supports)?.id ?? null);
    const modId = kind === 'dna' ? 1204 : 896;
    const request: NxmRequest = { token: nextId('nxm'), gameSlug: 'site', modId, fileId: modId * 10 + 7, gameId: target, modloaderKind: kind, receivedAt: new Date().toISOString() };
    // Not through receiveNxm: `?mock=nxmloader` shows two links for the same loader file side by side.
    state.pendingNxm.push(request);
    emit('nxm.received', request);
}

export function installMockApi(): void {
    const latency = modes.has('slow') ? 1500 : 0;
    const api: PreloadApi = {
        invoke: (async (command: CommandName, args?: unknown) => {
            await sleep(latency + 60 + Math.random() * 180);
            try {
                // The same checks main's router makes, so a call the app would refuse fails here too.
                const checked = checkCommand(command, args, (name) => Object.hasOwn(handlers, name));
                const handler = handlers[checked.name] as (a: unknown) => unknown;
                return { ok: true, value: clone(await handler(checked.args)) };
            } catch (error) {
                const code = error instanceof MockError || error instanceof AppError ? error.code : 'INTERNAL';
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
    // Sample activity (a running download, a done and a failed job) so the nav's jobs block has
    // something to show; ?mock=quiet starts without it.
    seedCollections();
    if (!modes.has('quiet')) seedJobs();
    if (modes.has('nxm')) window.setTimeout(() => emitNxm(), 3000);
    if (modes.has('nxmcollection')) window.setTimeout(() => emitNxmCollection(), 3000);
    // A "Mod manager download" of a game config, for a game nobody manages yet.
    if (modes.has('nxmconfig')) {
        window.setTimeout(() => {
            const request: NxmRequest = { token: nextId('nxm'), gameSlug: 'lockdownprotocol', modId: 12, fileId: 34, gameId: null, modloaderKind: null, gameConfig: true, receivedAt: new Date().toISOString() };
            state.pendingNxm.push(request);
            emit('nxm.received', request);
        }, 3000);
    }
    if (modes.has('nxmloader')) {
        window.setTimeout(() => {
            emitNxmLoader('dna');
            emitNxmLoader('dna', null);
        }, 2000);
    }
    if (modes.has('question')) window.setTimeout(() => startAskingJob(), 2000);
    if (modes.has('notice')) window.setTimeout(() => startNoticeJob(), 2000);
    Object.assign(window, {
        umhMock: {
            nxm: emitNxm,
            nxmCollection: emitNxmCollection,
            nxmLoader: emitNxmLoader,
            nxmFail: () => {
                state.nxmFailNext = true;
            },
            loaderFail: (kind: ModloaderKind = 'ue4ss') => {
                const game = state.games.find((g) => g.id === state.settings.activeGameId);
                return startJob({ kind: 'modloader', ...(game ? { subject: { kind: 'modloader' as const, gameId: game.id, loader: kind, part: null } } : {}), title: `Install ${LOADER_NAMES[kind]} for ${game?.name ?? 'game'}`, gameId: game?.id ?? null, duration: 2500, fail: 'Connection reset by GitHub' });
            },
            job: (fail = false) => startJob({ kind: 'install', title: fail ? 'Install Broken Mod' : 'Install Example Mod', gameId: state.settings.activeGameId, duration: 6000, fail: fail ? 'Archive is corrupt (CRC mismatch)' : undefined }),
            question: startAskingJob,
            notice: startNoticeJob,
            fail: () => startJob({ kind: 'download', title: 'Download Example Mod', gameId: state.settings.activeGameId, duration: 2000, fail: 'Connection reset by Nexus CDN' }),
            update: () => handlers['updater.install'](undefined),
            state,
        },
    });
    console.info('%c[UE Mod Hub] Using the in-memory mock API (dev:web). Try ?mock=fresh, ?mock=nxm or window.umhMock', 'color:#77a3f9');
}
