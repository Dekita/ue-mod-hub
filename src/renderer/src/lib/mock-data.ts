/**
 * Fixture data for the development mock API (mock-api.ts). Never imported by production code.
 */
import type {
    DetectedGame,
    GameDefinition,
    InstalledMod,
    ManagedGame,
    ModloaderSource,
    ModloaderSpec,
    ModloaderStatus,
    NexusFile,
    NexusMod,
    ServerEntry,
    Settings,
    Ue4ssSettings,
} from '@shared/types';
import deltaCard from './mock-art/mgs-delta-card.webp';
import palworldBg1 from './mock-art/palworld-bg1.webp';
import palworldBg2 from './mock-art/palworld-bg2.webp';
import palworldCard from './mock-art/palworld-card.webp';
import stellarBg1 from './mock-art/stellar-blade-bg1.webp';
import stellarCard from './mock-art/stellar-blade-card.webp';

const now = Date.now();
const iso = (minutesAgo: number) => new Date(now - minutesAgo * 60_000).toISOString();

export const PICTURES = [
    'https://staticdelivery.nexusmods.com/mods/6063/images/1313/1313-1712987634-744711640.png',
    'https://staticdelivery.nexusmods.com/mods/6063/images/1678/1678-1720655960-891455967.png',
];

const UE4SS_GITHUB: ModloaderSource = { type: 'github', repo: 'UE4SS-RE/RE-UE4SS', tag: 'v3.0.1' };
const UE4SS_CUSTOM: ModloaderSource = { type: 'url', url: 'https://github.com/Chrisr0/RE-UE4SS/releases/download/3.1.0-6/UE4SS_v3.1.0-6.zip', version: '3.1.0-6' };
/** The modding-tools pages live under the "site" Nexus game domain. */
const UE4SS_NEXUS: ModloaderSource = { type: 'nexus', game: 'site', modId: 896 };
const DNA_NEXUS: ModloaderSource = { type: 'nexus', game: 'site', modId: 1204 };
const DNA_GITHUB: ModloaderSource = { type: 'github', repo: 'dekita/DNA-UE', asset: '^DNA-.*\\.zip$' };

const ue4ss = (required: boolean, sources: ModloaderSource[] = [UE4SS_GITHUB]): ModloaderSpec => ({ kind: 'ue4ss', required, sources, patches: {}, settings: {} });
const dna = (sources: ModloaderSource[] = [DNA_GITHUB, DNA_NEXUS]): ModloaderSpec => ({ kind: 'dna', required: false, sources, patches: {}, settings: {} });

/** Nexus page of a loader's Nexus source, the way main builds it. */
function nexusPage(sources: readonly ModloaderSource[]): string | null {
    const source = sources.find((s) => s.type === 'nexus');
    return source?.type === 'nexus' ? `https://www.nexusmods.com/${source.game}/mods/${source.modId}?tab=files` : null;
}

/** A fresh (not installed) status for a catalog spec. */
export function statusFor(spec: ModloaderSpec, canDownloadFromNexus: boolean): ModloaderStatus {
    return {
        kind: spec.kind,
        state: 'notInstalled',
        required: spec.required,
        installedVersion: null,
        installedFrom: null,
        external: false,
        needsNexusLink: spec.sources[0]?.type === 'nexus' && !canDownloadFromNexus,
        nexusUrl: nexusPage(spec.sources),
    };
}

/** Seeded status: the catalog spec's defaults plus overrides. */
function seeded(spec: ModloaderSpec, extra: Partial<ModloaderStatus> = {}): ModloaderStatus {
    return { ...statusFor(spec, false), ...extra };
}

/** Sample art bundled for the mock (the real app serves art from app://game-art/…). */
const ART = {
    palworld: { card: palworldCard, backgrounds: [palworldBg1, palworldBg2] },
    'stellar-blade': { card: stellarCard, backgrounds: [stellarBg1] },
    'mgs-delta': { card: deltaCard, backgrounds: [] },
} as const;

type GameExtras = Pick<GameDefinition, 'description' | 'source' | 'art' | 'defaultThemeId' | 'themeVars'>;
const extras = (key: string, defaultThemeId: string | null, description: string | null, themeVars: Record<string, string> | null = null): GameExtras => {
    const art = ART[key as keyof typeof ART];
    return { description, source: 'builtin', art: art ? { card: art.card, backgrounds: [...art.backgrounds] } : { card: null, backgrounds: [] }, defaultThemeId, themeVars };
};

export const CATALOG: GameDefinition[] = [
    {
        key: 'palworld',
        name: 'Palworld',
        nexusSlug: 'palworld',
        appNexusModId: 1204,
        variants: {
            game: { platforms: { steam: { appId: '1623730', projectRoot: 'Pal', exe: 'Palworld' }, xbox: { appId: null, projectRoot: 'Pal', exe: 'gamelaunchhelper' } }, modloaders: [ue4ss(true)] },
            server: { platforms: { steam: { appId: '2394010', projectRoot: 'PalServer', exe: 'PalServer' } }, modloaders: [ue4ss(true)] },
        },
        ...extras('palworld', 'pals', 'Palworld is a game where you can catch your own party of creatures, have them build and farm at your base, while you explore and enjoy the game world with your friends.'),
    },
    {
        key: 'stellar-blade',
        name: 'Stellar Blade',
        nexusSlug: 'stellarblade',
        variants: {
            game: { platforms: { steam: { appId: '3489700', projectRoot: 'SB', exe: 'SB', launchViaStore: true } }, modloaders: [ue4ss(false, [UE4SS_CUSTOM]), dna()] },
            demo: { platforms: { steam: { appId: '3564860', projectRoot: 'SB', exe: 'SB', pathPattern: 'StellarBladeDemo' } }, modloaders: [ue4ss(false, [UE4SS_CUSTOM]), dna()] },
        },
        ...extras('stellar-blade', 'stellar', 'Stellar Blade is a stylish action-adventure game set in a post-apocalyptic sci-fi world, featuring fast-paced combat, cinematic storytelling, and breathtaking visuals.'),
    },
    {
        key: 'ff7rebirth',
        name: 'Final Fantasy VII Rebirth',
        nexusSlug: 'finalfantasy7rebirth',
        variants: { game: { platforms: { steam: { appId: '2909400', projectRoot: 'End', exe: 'ff7rebirth', launchViaStore: true } }, modloaders: [dna()] } },
        ...extras('ff7rebirth', 'mako', 'FF7 Rebirth is the bold continuation of the legendary RPG’s reimagining, expanding its world, deepening its story, and redefining what it means to embark on an epic journey.'),
    },
    {
        key: 'ff7remake',
        name: 'Final Fantasy VII Remake Intergrade',
        nexusSlug: 'finalfantasy7remake',
        variants: { game: { platforms: { steam: { appId: '1462040', projectRoot: 'End', exe: 'ff7remake', launchViaStore: true } }, modloaders: [] } },
        ...extras('ff7remake', 'ff7', 'Final Fantasy VII Remake Intergrade is a modern reimagining of the iconic RPG that not only defined an entire genre, but also changed the way we tell stories in video games.'),
    },
    {
        key: 'mgs-delta',
        name: 'Metal Gear Solid Delta: Snake Eater',
        nexusSlug: 'metalgearsoliddeltasnakeeater',
        variants: { game: { platforms: { steam: { appId: '2417610', projectRoot: 'MGSDelta', exe: 'MGSDelta' } }, modloaders: [ue4ss(false)] } },
        ...extras('mgs-delta', 'delta', 'A remake of the 2004 game METAL GEAR SOLID 3: SNAKE EATER, with the same gripping story and engrossing world, now with all new graphics and 3D audio.'),
    },
    {
        key: 'hogwarts-legacy',
        name: 'Hogwarts Legacy',
        nexusSlug: 'hogwartslegacy',
        variants: { game: { platforms: { steam: { appId: '1554650', projectRoot: 'Phoenix', exe: 'HogwartsLegacy' } }, modloaders: [ue4ss(false)] } },
        ...extras('hogwarts-legacy', 'hogleg', 'Hogwarts Legacy is an immersive, open-world action RPG set in the magical world first introduced in the Harry Potter book series.'),
    },
    {
        key: 'black-myth-wukong',
        name: 'Black Myth: Wukong',
        nexusSlug: 'blackmythwukong',
        variants: { game: { platforms: { steam: { appId: '2358720', projectRoot: 'b1', exe: 'b1' } }, modloaders: [ue4ss(false, [UE4SS_NEXUS]), dna([DNA_NEXUS])] } },
        ...extras('black-myth-wukong', 'khakii', 'Black Myth: Wukong is an action-adventure game based on the classic Chinese novel Journey to the West.'),
    },
    {
        key: 'tekken8',
        name: 'Tekken 8',
        nexusSlug: 'tekken8',
        variants: { game: { platforms: { steam: { appId: '2385860', projectRoot: 'Polaris', exe: 'Polaris-Win64-Shipping' } }, modloaders: [ue4ss(false)] } },
        ...extras('tekken8', 'ikon', 'Tekken 8 is the latest installment in the popular fighting game series, featuring a diverse cast of characters, stunning visuals, and fast-paced gameplay.'),
    },
    {
        key: 'the-killing-antidote',
        name: 'The Killing Antidote',
        nexusSlug: 'thekillingantidote',
        variants: { game: { platforms: { steam: { appId: '2254890', projectRoot: 'TheKillingAntidote', exe: 'TheKillingAntidote' } }, modloaders: [ue4ss(false)] } },
        ...extras('the-killing-antidote', 'dark', 'This is a TPS game. Shooting, fighting, dress-up, puzzle solving, and more.'),
    },
    {
        key: 'orcs-must-die-3',
        name: 'Orcs Must Die! 3',
        nexusSlug: 'orcsmustdie3',
        variants: { game: { platforms: { steam: { appId: '1029890', projectRoot: 'OMD', exe: 'Orcs Must Die! 3' } }, modloaders: [ue4ss(false)] } },
        // A game that ships its own theme file (exercises "Match my game" with themeVars).
        ...extras('orcs-must-die-3', '4', 'Orcs Must Die! 3 is a high-octane tower defense and third-person action hybrid where players face relentless waves of orcs using traps, weapons, and magic.', {
            '--dek-body-color': '#120b06',
            '--dek-text-color': '#f1e3cf',
            '--dek-modal-body-color': '#1d120a',
            '--dek-modal-border-color': '#3a2414',
            '--dek-card-body-color': '#24170d',
            '--dek-primary-normal': '#7a3d17',
            '--dek-primary-light': '#c0703a',
            '--dek-success-normal': 'rgb(96, 128, 38)',
            '--dek-success-darker': '#3f5418',
            '--dek-warning-normal': 'hsl(36, 85%, 55%)',
            '--dek-info-normal': '#5a3a22',
            '--dek-danger-normal': '#8c2a1e',
        }),
    },
    {
        key: 'my-custom-game',
        name: 'My Custom Game',
        nexusSlug: null,
        variants: { game: { platforms: { steam: { appId: null, projectRoot: 'Custom', exe: 'Custom' } }, modloaders: [] } },
        ...extras('my-custom-game', null, 'A game added from a JSON file in the game configs folder (no art yet).'),
        source: 'user',
    },
];

/** The catalog spec of one loader of a game variant (the mock's games always have it). */
function spec(gameKey: string, variant: 'game' | 'demo' | 'server', kind: ModloaderStatus['kind']): ModloaderSpec {
    const found = CATALOG.find((g) => g.key === gameKey)?.variants[variant]?.modloaders.find((m) => m.kind === kind);
    if (!found) throw new Error(`mock catalog: ${gameKey}/${variant} has no ${kind}`);
    return found;
}

type GameSeed = Pick<ManagedGame, 'id' | 'gameKey' | 'platform' | 'variant' | 'name' | 'nexusSlug' | 'path' | 'modloaders'> & Partial<ManagedGame>;
const managed = (seed: GameSeed): ManagedGame => ({ custom: false, valid: true, installedModCount: 0, enabledModCount: 0, ...seed });

/**
 * One game per loader case: UE4SS only (installed / not installed / external), UE4SS + DNA
 * (DNA missing / installed / Nexus-link only), no loader at all, and a missing install folder.
 */
export function initialGames(): ManagedGame[] {
    return [
        managed({
            id: 'palworld.steam.game', gameKey: 'palworld', platform: 'steam', variant: 'game', name: 'Palworld', nexusSlug: 'palworld',
            path: 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Palworld',
            modloaders: [seeded(spec('palworld', 'game', 'ue4ss'), { state: 'installed', installedVersion: 'v3.0.1', installedFrom: 'github' })],
            installedModCount: 6, enabledModCount: 5,
        }),
        managed({
            id: 'stellar-blade.steam.game', gameKey: 'stellar-blade', platform: 'steam', variant: 'game', name: 'Stellar Blade', nexusSlug: 'stellarblade',
            path: 'D:\\SteamLibrary\\steamapps\\common\\StellarBlade',
            modloaders: [seeded(spec('stellar-blade', 'game', 'ue4ss')), seeded(spec('stellar-blade', 'game', 'dna'))],
            installedModCount: 3, enabledModCount: 3,
        }),
        managed({
            id: 'stellar-blade.steam.demo', gameKey: 'stellar-blade', platform: 'steam', variant: 'demo', name: 'Stellar Blade Demo', nexusSlug: 'stellarblade',
            path: 'D:\\SteamLibrary\\steamapps\\common\\StellarBladeDemo',
            modloaders: [
                seeded(spec('stellar-blade', 'demo', 'ue4ss'), { state: 'installed', installedVersion: '3.1.0-6', installedFrom: 'url' }),
                seeded(spec('stellar-blade', 'demo', 'dna'), { state: 'installed', installedVersion: '1.2.0', installedFrom: 'github' }),
            ],
            installedModCount: 2, enabledModCount: 2,
        }),
        managed({
            id: 'black-myth-wukong.steam.game', gameKey: 'black-myth-wukong', platform: 'steam', variant: 'game', name: 'Black Myth: Wukong', nexusSlug: 'blackmythwukong',
            path: 'D:\\SteamLibrary\\steamapps\\common\\BlackMythWukong',
            // UE4SS: Nexus first but not flagged, so the install command fails with NEXUS_PREMIUM_REQUIRED.
            // DNA: Nexus only and flagged, so the row sends the user to the Nexus page.
            modloaders: [seeded(spec('black-myth-wukong', 'game', 'ue4ss'), { needsNexusLink: false }), seeded(spec('black-myth-wukong', 'game', 'dna'), { needsNexusLink: true })],
            installedModCount: 1, enabledModCount: 1,
        }),
        managed({
            id: 'palworld.steam.server', gameKey: 'palworld', platform: 'steam', variant: 'server', name: 'Palworld', nexusSlug: 'palworld',
            path: 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\PalServer',
            modloaders: [seeded(spec('palworld', 'server', 'ue4ss'), { state: 'installed', external: true })],
        }),
        managed({
            id: 'hogwarts-legacy.epic.game', gameKey: 'hogwarts-legacy', platform: 'epic', variant: 'game', name: 'Hogwarts Legacy', nexusSlug: 'hogwartslegacy',
            path: 'D:\\Epic Games\\HogwartsLegacy',
            modloaders: [seeded(spec('hogwarts-legacy', 'game', 'ue4ss'))],
        }),
        managed({
            id: 'ff7remake.steam.game', gameKey: 'ff7remake', platform: 'steam', variant: 'game', name: 'Final Fantasy VII Remake Intergrade', nexusSlug: 'finalfantasy7remake',
            path: 'E:\\Games\\FINAL FANTASY VII REMAKE',
            modloaders: [],
        }),
        managed({
            id: 'ff7rebirth.steam.game', gameKey: 'ff7rebirth', platform: 'steam', variant: 'game', name: 'Final Fantasy VII Rebirth', nexusSlug: 'finalfantasy7rebirth',
            path: 'E:\\Games\\FINAL FANTASY VII REBIRTH', valid: false,
            modloaders: [seeded(spec('ff7rebirth', 'game', 'dna'))],
        }),
    ];
}

export function detectedGames(managed: ManagedGame[]): DetectedGame[] {
    const ids = new Set(managed.map((g) => g.id));
    const found: Omit<DetectedGame, 'alreadyManaged'>[] = [
        { gameKey: 'palworld', name: 'Palworld', platform: 'steam', variant: 'game', path: 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Palworld' },
        { gameKey: 'palworld', name: 'Palworld Dedicated Server', platform: 'steam', variant: 'server', path: 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\PalServer' },
        { gameKey: 'stellar-blade', name: 'Stellar Blade', platform: 'steam', variant: 'game', path: 'D:\\SteamLibrary\\steamapps\\common\\StellarBlade' },
        { gameKey: 'hogwarts-legacy', name: 'Hogwarts Legacy', platform: 'epic', variant: 'game', path: 'D:\\Epic Games\\HogwartsLegacy' },
        { gameKey: 'mgs-delta', name: 'Metal Gear Solid Delta: Snake Eater', platform: 'steam', variant: 'game', path: 'D:\\SteamLibrary\\steamapps\\common\\MGSDelta' },
        { gameKey: 'tekken8', name: 'Tekken 8', platform: 'steam', variant: 'game', path: 'D:\\SteamLibrary\\steamapps\\common\\TEKKEN 8' },
    ];
    return found.map((g) => ({ ...g, alreadyManaged: ids.has(`${g.gameKey}.${g.platform}.${g.variant}`) }));
}

export const DEFAULT_SETTINGS: Settings = {
    locale: 'en',
    appearance: { theme: 'auto', background: 'active:1', backgroundOpacity: 0.35, textFont: 'lexend', headingFont: 'lexend-zetta', textSize: 'md' },
    startup: { launchAtLogin: false, startMinimized: false, minimizeToTray: true },
    integrations: { nxmLinks: true, discordRpc: true },
    updates: { auto: true },
    devtools: false,
    onboarded: true,
    cacheDir: 'C:\\Users\\Demo\\AppData\\Roaming\\UE Mod Hub\\ModCache',
    activeGameId: 'palworld.steam.game',
};

// ───────────────────────── nexus content ─────────────────────────

const FRIENDLY_DESCRIPTION = `[center][size=6][b]Better Pal Storage[/b][/size]
[i]Bigger boxes, smarter sorting, fewer headaches.[/i][/center]

[heading]Features[/heading]
[list]
[*]Doubles the capacity of every [b]Pal Box[/b] page
[*]Adds sorting by [color=#6ec0fd]element[/color], [color=orange]level[/color] and [u]work suitability[/u]
[*]Compatible with dedicated servers
[/list]

[heading]Installation[/heading]
[list=1]
[*]Install [url=https://github.com/UE4SS-RE/RE-UE4SS]UE4SS[/url] (UE Mod Hub does this for you)
[*]Install this mod through UE Mod Hub
[*]Launch the game
[/list]

[quote=ModAuthor]Please report bugs on the Posts tab, not in DMs![/quote]

[spoiler]The secret sort order is: Lamball first, always.[/spoiler]

[code]
[Settings]
ExtraPages=2
SortMode=Element
[/code]

Video showcase: [youtube]dQw4w9WgXcQ[/youtube]
[line]
Thanks to everyone who tested &amp; gave feedback &mdash; you&#39;re great.
[img]${PICTURES[0]}[/img]`;

/** Hostile sample: every tag parameter tries to inject script. Must render inert. */
export const HOSTILE_DESCRIPTION = `[b]Totally normal mod[/b] (hostile description sample)<br />
[url=javascript:alert('xss')]Click me for free stuff[/url]<br />
[url= JaVaScRiPt:alert(1)]Mixed case javascript[/url]<br />
[url=java&#x09;script:alert(1)]Entity-split javascript[/url]<br />
[url]data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==[/url]<br />
[url=file:///C:/Windows/System32/calc.exe]Open calculator[/url]<br />
[img]javascript:alert(1)[/img] [img]http://insecure.example.com/tracker.png[/img] [img]data:image/svg+xml,<svg onload=alert(1)>[/img]<br />
[color=red;background:url(javascript:alert(1))]Styled text[/color]<br />
[color=#f00" onmouseover="alert(1)]Attribute break-out attempt[/color]<br />
[size=7" onmouseover="alert(1)]Big text[/size]<br />
[font=Arial;}</style><script>alert(1)</script>]Font tag[/font]<br />
[quote=<b onmouseover=alert(1)>evil</b>]Quoted text[/quote]<br />
<script>alert('xss')</script><br />
<img src=x onerror=alert(1)><br />
<a href="javascript:alert(1)">raw html link</a><br />
[youtube]"><script>alert(1)</script>[/youtube]<br />
[b][i][u]Unclosed nesting that never ends...<br />
[/list][/quote] stray closing tags [unknown]unknown tag[/unknown]`;

interface ModSeed {
    modId: number;
    name: string;
    summary: string;
    author: string;
    version: string;
    downloads: number;
    endorsements: number;
    description: string;
    minutesAgo: number;
    adult?: boolean;
}

const MOD_SEEDS: ModSeed[] = [
    { modId: 1204, name: 'UE Mod Hub Companion', summary: 'Mod manager integration for Palworld servers.', author: 'DekitaRPG', version: '1.4.2', downloads: 48210, endorsements: 2210, description: FRIENDLY_DESCRIPTION, minutesAgo: 60 * 30 },
    { modId: 1313, name: 'Better Pal Storage', summary: 'Bigger Pal Box with element & level sorting.', author: 'BoxWizard', version: '2.1.0', downloads: 192840, endorsements: 8840, description: FRIENDLY_DESCRIPTION, minutesAgo: 90 },
    { modId: 1678, name: 'Faster Base Workers', summary: 'Pals at your base work 50% faster. Configurable.', author: 'Lamball_Enjoyer', version: '0.9.3', downloads: 88112, endorsements: 3102, description: FRIENDLY_DESCRIPTION, minutesAgo: 60 * 5 },
    { modId: 2001, name: 'Hostile Description Sample', summary: 'A mod whose description tries every injection trick. Should render inert.', author: '<script>alert(1)</script>', version: '6.6.6', downloads: 13, endorsements: 0, description: HOSTILE_DESCRIPTION, minutesAgo: 12 },
    { modId: 1520, name: 'Night Sky Overhaul', summary: 'Rebuilt skybox with real constellations and a brighter moon.', author: 'Stargazer', version: '3.0', downloads: 30450, endorsements: 1820, description: 'Simple description with a link to [url=https://www.nexusmods.com]Nexus Mods[/url].\nNew lines become breaks.', minutesAgo: 60 * 24 * 3 },
    { modId: 1777, name: 'No Stamina Drain While Gliding', summary: 'Glide forever. That is the mod.', author: 'SkyPal', version: '1.0.1', downloads: 120400, endorsements: 5021, description: '[size=5]Glide forever.[/size]', minutesAgo: 60 * 24 * 10 },
    { modId: 1890, name: 'Quality of Life Pack', summary: 'Dozens of small UI fixes, each one toggleable in the config file.', author: 'QoLGuy', version: '5.2.0', downloads: 76000, endorsements: 2500, description: FRIENDLY_DESCRIPTION, minutesAgo: 60 * 48 },
    { modId: 1999, name: 'Very Long Mod Name That Keeps Going To Test Truncation In Cards And Lists Everywhere', summary: 'Tests overflow handling with a deliberately long summary that wraps onto several lines in narrow layouts and should be clamped nicely.', author: 'EdgeCase', version: '0.0.1-alpha+build.20251123', downloads: 7, endorsements: 1, description: '', minutesAgo: 3 },
    { modId: 2100, name: 'Swimsuit Outfit Pack', summary: 'Adds beachwear outfits for every Pal tamer. Marked as adult content.', author: 'Tailor', version: '1.1', downloads: 51200, endorsements: 1404, description: '[b]Adult-flagged sample.[/b] The picture is blurred until you choose to see it.', minutesAgo: 60 * 7, adult: true },
];

const FILLER_NAMES = ['Better', 'Faster', 'Quieter', 'Brighter', 'Smarter', 'Bigger', 'Cozier', 'Wilder'];
const FILLER_THINGS = ['Crafting', 'Pal Boxes', 'Farming', 'Base Lights', 'Gliders', 'Mining', 'Cooking', 'Inventory', 'Weather', 'Map Icons'];

/** `?mock=many`: a large Nexus feed (stress test for the browse grid). */
export function manyNexusMods(gameSlug: string, count = 150): NexusMod[] {
    const base = nexusMods(gameSlug);
    const extra = Array.from({ length: count }, (_, i): NexusMod => {
        const modId = 5000 + i;
        const name = `${FILLER_NAMES[i % FILLER_NAMES.length]} ${FILLER_THINGS[i % FILLER_THINGS.length]} ${Math.floor(i / 80) + 1}.${i % 10}`;
        return {
            ...(base[i % base.length] as NexusMod),
            modId,
            name,
            summary: `Generated mod #${i + 1} for list performance testing.`,
            description: `Generated description for [b]${name}[/b].`,
            pictureUrl: i % 4 === 3 ? null : (PICTURES[i % 2] ?? null),
            downloads: 1000 + ((i * 7919) % 90000),
            endorsements: 10 + ((i * 104729) % 4000),
            adult: i % 37 === 5,
            updatedAt: iso(i * 47),
            url: `https://www.nexusmods.com/${gameSlug}/mods/${modId}`,
        };
    });
    return [...base, ...extra];
}

/** `?mock=many`: hundreds of installed mods (stress test for the installed list). */
export function manyInstalledMods(count = 320): InstalledMod[] {
    const targets: InstalledMod['target'][] = ['pakMods', 'ue4ssMods', 'logicMods', 'pakMods', 'binaries'];
    return Array.from({ length: count }, (_, i): InstalledMod => {
        const modId = 5000 + i;
        const nexus = i % 9 !== 4;
        const name = `${FILLER_NAMES[i % FILLER_NAMES.length]} ${FILLER_THINGS[i % FILLER_THINGS.length]} ${Math.floor(i / 80) + 1}.${i % 10}`;
        return {
            key: nexus ? `nexus:${modId}` : `local:generated-${i}`,
            source: nexus ? 'nexus' : 'local',
            name,
            version: `${1 + (i % 4)}.${i % 10}.0`,
            enabled: i % 6 !== 0,
            target: targets[i % targets.length] ?? 'pakMods',
            nexus: nexus ? { modId, fileId: modId * 10 + 3 } : null,
            archiveName: `generated-${i}.zip`,
            archiveAvailable: i % 23 !== 7,
            installedAt: iso(i * 90),
            fileCount: 1 + (i % 12),
            files: [`Pal/Content/Paks/~mods/Generated${i}_P.pak`],
            pictureUrl: nexus && i % 3 !== 2 ? (PICTURES[i % 2] ?? null) : null,
            summary: null,
        };
    });
}

export function nexusMods(gameSlug: string): NexusMod[] {
    return MOD_SEEDS.map((seed, index) => ({
        modId: seed.modId,
        gameSlug,
        name: seed.name,
        summary: seed.summary,
        description: seed.description,
        pictureUrl: index % 3 === 2 ? null : (PICTURES[index % 2] ?? null),
        version: seed.version,
        author: seed.author,
        uploaderName: seed.author,
        uploaderProfileUrl: 'https://www.nexusmods.com/users/72870268',
        downloads: seed.downloads,
        uniqueDownloads: Math.round(seed.downloads * 0.8),
        endorsements: seed.endorsements,
        createdAt: iso(seed.minutesAgo + 60 * 24 * 30),
        updatedAt: iso(seed.minutesAgo),
        available: true,
        adult: seed.adult ?? false,
        url: `https://www.nexusmods.com/${gameSlug}/mods/${seed.modId}`,
    }));
}

export function nexusFiles(modId: number): NexusFile[] {
    return [
        { fileId: modId * 10 + 3, name: 'Main File', fileName: `mod-${modId}-main-2.1.0.zip`, version: '2.1.0', category: 'main', isPrimary: true, sizeBytes: 4_812_334, uploadedAt: iso(90), description: 'The main file. Install this one.', changelogHtml: '<ul><li>Fixed sorting</li></ul>' },
        { fileId: modId * 10 + 2, name: 'Optional: Extra Pages', fileName: `mod-${modId}-extra.zip`, version: '2.1.0', category: 'optional', isPrimary: false, sizeBytes: 120_400, uploadedAt: iso(95), description: 'Adds two more pages.', changelogHtml: null },
        { fileId: modId * 10 + 1, name: 'Main File (old)', fileName: `mod-${modId}-main-2.0.0.zip`, version: '2.0.0', category: 'old', isPrimary: false, sizeBytes: 4_700_000, uploadedAt: iso(60 * 24 * 20), description: 'Previous version.', changelogHtml: null },
    ];
}

export function initialMods(): Record<string, InstalledMod[]> {
    const nexusMod = (modId: number, name: string, version: string, enabled: boolean, target: InstalledMod['target'], pic: string | null, minutesAgo: number): InstalledMod => ({
        key: `nexus:${modId}`,
        source: 'nexus',
        name,
        version,
        enabled,
        target,
        nexus: { modId, fileId: modId * 10 + 3 },
        archiveName: `mod-${modId}-main-${version}.zip`,
        archiveAvailable: true,
        installedAt: iso(minutesAgo),
        fileCount: 3 + (modId % 7),
        files: [`Pal/Binaries/Win64/Mods/Mod${modId}/Scripts/main.lua`, `Pal/Binaries/Win64/Mods/Mod${modId}/enabled.txt`, `Pal/Content/Paks/~mods/Mod${modId}_P.pak`],
        pictureUrl: pic,
        summary: 'Installed from Nexus Mods.',
    });
    return {
        'palworld.steam.game': [
            nexusMod(1313, 'Better Pal Storage', '2.0.0', true, 'ue4ssMods', PICTURES[0] ?? null, 60 * 24 * 4),
            nexusMod(1678, 'Faster Base Workers', '0.9.3', true, 'pakMods', PICTURES[1] ?? null, 60 * 24 * 2),
            nexusMod(1777, 'No Stamina Drain While Gliding', '1.0.1', true, 'logicMods', null, 60 * 24 * 12),
            nexusMod(1890, 'Quality of Life Pack', '5.1.0', false, 'ue4ssMods', PICTURES[0] ?? null, 60 * 24 * 30),
            nexusMod(1520, 'Night Sky Overhaul', '3.0', true, 'pakMods', null, 60 * 5),
            {
                key: 'local:my-custom-tweaks',
                source: 'local',
                name: 'My Custom Tweaks',
                version: '1.0',
                enabled: true,
                target: 'pakMods',
                nexus: null,
                archiveName: 'my-custom-tweaks.zip',
                archiveAvailable: false,
                installedAt: iso(60 * 24),
                fileCount: 1,
                files: ['Pal/Content/Paks/~mods/MyTweaks_P.pak'],
                pictureUrl: null,
                summary: null,
            },
        ],
        'stellar-blade.steam.game': [
            nexusMod(301, 'Nikke Outfit Pack', '1.2', true, 'pakMods', PICTURES[1] ?? null, 60 * 24),
            nexusMod(302, 'Photo Mode Unlocked', '0.4', true, 'ue4ssMods', null, 60 * 72),
            nexusMod(305, 'DekCNS Outfit Lists', '1.1.0', true, 'dnaMods', null, 60 * 30),
        ],
        'stellar-blade.steam.demo': [
            nexusMod(305, 'DekCNS Outfit Lists', '1.1.0', true, 'dnaMods', null, 60 * 30),
            nexusMod(306, 'Stellar Blade Tuner', '0.3.0', true, 'dnaPatches', null, 60 * 50),
        ],
        'black-myth-wukong.steam.game': [nexusMod(410, 'Faster Staff Spin', '1.0', true, 'dnaPatches', null, 60 * 90)],
        'palworld.steam.server': [],
        'hogwarts-legacy.epic.game': [],
        'ff7remake.steam.game': [],
        'ff7rebirth.steam.game': [],
    };
}

export function servers(): ServerEntry[] {
    return [
        { id: 'srv-1', gameKey: 'palworld', name: 'Pal Paradise [PvE] Modded', description: 'Friendly PvE community. Boosted rates, weekly events. Join our Discord!', longDescription: '## Rules\n- Be nice\n- No griefing\n\n[Website](https://example.com) · [Bad link](javascript:alert(1))\n\n<script>alert(1)</script>', splashUrl: PICTURES[0] ?? null, logoUrl: null, gameVersion: 'v0.6.1', platform: 'steam', players: 23, maxPlayers: 32, hasPassword: false, discordInvite: 'https://discord.gg/WyTdramBkm', requiredModCount: 4, optionalModCount: 2, hasSavedPassword: false },
        { id: 'srv-2', gameKey: 'palworld', name: 'Hardcore Survival 2x', description: 'Permadeath, no fast travel, hunger x2. Password on Discord.', longDescription: null, splashUrl: PICTURES[1] ?? null, logoUrl: null, gameVersion: 'v0.6.1', platform: 'steam', players: 7, maxPlayers: 16, hasPassword: true, discordInvite: null, requiredModCount: 2, optionalModCount: 0, hasSavedPassword: true },
        { id: 'srv-3', gameKey: 'palworld', name: `${String.fromCharCode(0x202e)}gnirts desrever${String.fromCharCode(0x202c)} Bidi trick server`, description: 'Tests that untrusted text is rendered as plain text <b>not bold</b>.', longDescription: null, splashUrl: null, logoUrl: null, gameVersion: null, platform: null, players: null, maxPlayers: null, hasPassword: false, discordInvite: null, requiredModCount: 0, optionalModCount: 0, hasSavedPassword: false },
        { id: 'srv-4', gameKey: 'palworld', name: 'Vanilla+ Friends', description: 'Unmodded server with a couple of optional quality-of-life mods. Casual pace, no wipes.', longDescription: 'Optional mods make building nicer but you can join without them.', splashUrl: PICTURES[1] ?? null, logoUrl: PICTURES[0] ?? null, gameVersion: 'v0.6.1', platform: 'steam', players: 32, maxPlayers: 32, hasPassword: false, discordInvite: 'https://discord.gg/example', requiredModCount: 0, optionalModCount: 3, hasSavedPassword: false },
        { id: 'srv-5', gameKey: 'palworld', name: 'Private Guild Hall', description: 'Guild members only. Ask an officer for the password.', longDescription: null, splashUrl: null, logoUrl: null, gameVersion: 'v0.6.0', platform: 'steam', players: 3, maxPlayers: 10, hasPassword: true, discordInvite: null, requiredModCount: 6, optionalModCount: 1, hasSavedPassword: false },
    ];
}

export const UE4SS_SETTINGS: Ue4ssSettings = {
    Overrides: { ModsFolderPath: '' },
    General: { EnableHotReloadSystem: '1', UseCache: '1', InvalidateCacheIfDLLDiffers: '1', SecondsToScanBeforeGivingUp: '30', bUseUObjectArrayCache: 'true' },
    EngineVersionOverride: { MajorVersion: '', MinorVersion: '' },
    Debug: { ConsoleEnabled: '0', GuiConsoleEnabled: '0', GuiConsoleVisible: '0', GuiConsoleFontScaling: '1', GraphicsAPI: 'opengl', LiveViewObjectsPerGroup: '32768' },
    Threads: { SigScannerNumThreads: '8', SigScannerMultithreadingModuleSizeThreshold: '16777216' },
    Memory: { MaxMemoryUsageDuringAssetLoading: '80' },
    Hooks: { HookProcessInternal: '1', HookProcessLocalScriptFunction: '1', HookInitGameState: '1', HookCallFunctionByNameWithArguments: '1', HookBeginPlay: '1', HookLocalPlayerExec: '1', FExecVTableOffsetInLocalPlayer: '0x28' },
    CrashDump: { EnableDumping: '1', FullMemoryDump: '0' },
    ExperimentalFeatures: { GUIUFunctionCaller: '1' },
};

const SCOPES = ['main', 'games', 'mods', 'nexus', 'jobs', 'updater', 'ipc'];
const MESSAGES = [
    ['INFO ', 'Window ready'],
    ['INFO ', 'Loaded 3 managed games'],
    ['DEBUG', 'Cache hit for nexus feed palworld/trending'],
    ['WARN ', 'Nexus rate limit low: 12 requests left this hour'],
    ['INFO ', 'Installed "Better Pal Storage" (3 files)'],
    ['ERROR', 'Failed to download file 16783: NETWORK socket hang up'],
    ['INFO ', 'Discord RPC connected'],
];

export function appLogLine(i: number, at = new Date()): string {
    const [level, message] = MESSAGES[i % MESSAGES.length]!;
    return `${at.toISOString()} ${level} [${SCOPES[i % SCOPES.length]}] ${message}`;
}

export function initialAppLog(lines = 1500): string {
    const start = now - lines * 1000;
    return Array.from({ length: lines }, (_, i) => appLogLine(i, new Date(start + i * 1000))).join('\n');
}

export function initialUe4ssLog(): string {
    const lines = [
        '[2025-11-23 18:02:11.512] UE4SS - v3.0.1 - Git SHA #0f3d6c2',
        '[2025-11-23 18:02:11.513] Global configuration loaded',
        '[2025-11-23 18:02:11.640] Scan attempts: 1, Scan succeeded for: GUObjectArray',
        '[2025-11-23 18:02:11.701] Warning: Could not find FText::FText signature, some features may not work',
        '[2025-11-23 18:02:12.004] Starting Lua mod \'BetterPalStorage\'',
        '[2025-11-23 18:02:12.120] [Lua] [BetterPalStorage] Registered 4 hooks',
        '[2025-11-23 18:02:12.350] Error: [Lua] [QoLPack] main.lua:42: attempt to index a nil value (field \'Config\')',
        '[2025-11-23 18:02:12.351] Starting Lua mod \'FasterWorkers\'',
        '[2025-11-23 18:02:13.000] Game loaded',
    ];
    return lines.join('\n');
}
