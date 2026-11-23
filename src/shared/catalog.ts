/**
 * Built-in game catalog (ported from the previous app's game-map.js).
 *
 * `pathPattern` sources are matched case-insensitively against the install path with forward slashes.
 * `patches` keys are relative to the install dir.
 */
import type { GameDefinition, ModloaderSpec } from './types';

const UE4SS_STABLE = 'v3.0.1';

function ue4ss(overrides: Partial<ModloaderSpec> & Pick<ModloaderSpec, 'required'>): ModloaderSpec {
    return { kind: 'ue4ss', channel: 'stable', version: UE4SS_STABLE, patches: {}, settings: {}, ...overrides };
}

const PALWORLD_UE4SS_SETTINGS = { 'General.bUseUObjectArrayCache': false };
const STELLAR_BLADE_UE4SS = ue4ss({
    channel: 'custom',
    version: undefined,
    url: 'https://github.com/Chrisr0/RE-UE4SS/releases/download/3.1.0-6/UE4SS_v3.1.0-6.zip',
    required: false,
    stripArchiveRoot: true,
    settings: { 'General.bUseUObjectArrayCache': true, 'General.EnableHotReloadSystem': 0 },
});

export const GAME_CATALOG: GameDefinition[] = [
    {
        key: 'palworld',
        name: 'Palworld',
        nexusSlug: 'palworld',
        appNexusModId: 2017,
        variants: {
            game: {
                platforms: {
                    steam: { appId: '1623730', projectRoot: 'Pal', exe: 'Palworld' },
                    xbox: { appId: null, projectRoot: 'Pal', exe: 'gamelaunchhelper' },
                },
                modloader: ue4ss({ required: true, settings: PALWORLD_UE4SS_SETTINGS }),
            },
            server: {
                // The dedicated server's Unreal project folder is "Pal" (PalServer/Pal/Binaries/Win64).
                platforms: { steam: { appId: '2394010', projectRoot: 'Pal', exe: 'PalServer' } },
                modloader: ue4ss({
                    required: true,
                    settings: PALWORLD_UE4SS_SETTINGS,
                    patches: {
                        'Pal/Binaries/Win64/Mods/BPModLoaderMod/Scripts/main.lua':
                            'https://raw.githubusercontent.com/Okaetsu/RE-UE4SS/refs/heads/logicmod-temp-fix/assets/Mods/BPModLoaderMod/Scripts/main.lua',
                    },
                }),
            },
        },
    },
    {
        key: 'ff7remake',
        name: 'Final Fantasy VII Remake Integrade',
        nexusSlug: 'finalfantasy7remake',
        variants: {
            game: { platforms: { steam: { appId: '1462040', projectRoot: 'End', exe: 'ff7remake', launchViaStore: true } } },
        },
    },
    {
        key: 'ff7rebirth',
        name: 'Final Fantasy VII Rebirth',
        nexusSlug: 'finalfantasy7rebirth',
        appNexusModId: 69,
        variants: {
            game: { platforms: { steam: { appId: '2909400', projectRoot: 'End', exe: 'ff7rebirth', launchViaStore: true } } },
        },
    },
    {
        key: 'hogwarts-legacy',
        name: 'Hogwarts Legacy',
        nexusSlug: 'hogwartslegacy',
        variants: {
            game: {
                platforms: { steam: { appId: '1554650', projectRoot: 'Phoenix', exe: 'HogwartsLegacy' } },
                modloader: ue4ss({ required: false }),
            },
        },
    },
    {
        key: 'black-myth-wukong',
        name: 'Black Myth: Wukong',
        nexusSlug: 'blackmythwukong',
        variants: {
            game: {
                platforms: { steam: { appId: '2358720', projectRoot: 'b1', exe: 'b1' } },
                modloader: ue4ss({ required: false }),
            },
        },
    },
    {
        key: 'lockdown-protocol',
        name: 'Lockdown Protocol',
        nexusSlug: 'lockdownprotocol',
        variants: {
            game: {
                platforms: { steam: { appId: '1683320', projectRoot: 'LockdownProtocol', exe: 'LockdownProtocol' } },
                modloader: ue4ss({ required: false }),
            },
        },
    },
    {
        key: 'orcs-must-die-3',
        name: 'Orcs Must Die! 3',
        nexusSlug: 'orcsmustdie3',
        variants: {
            game: {
                platforms: { steam: { appId: '1029890', projectRoot: 'OMD', exe: 'Orcs Must Die! 3' } },
                modloader: ue4ss({ required: false }),
            },
        },
    },
    {
        key: 'orcs-must-die-deathtrap',
        name: 'Orcs Must Die! Deathtrap',
        nexusSlug: 'orcsmustdiedeathtrap',
        variants: {
            game: {
                platforms: { steam: { appId: '2273980', projectRoot: 'OMD', exe: 'OMD-Win64-Shipping' } },
                modloader: ue4ss({ required: false }),
            },
        },
    },
    {
        key: 'stellar-blade',
        name: 'Stellar Blade',
        nexusSlug: 'stellarblade',
        appNexusModId: 206,
        variants: {
            demo: {
                platforms: {
                    steam: { appId: '3564860', projectRoot: 'SB', exe: 'SB', pathPattern: '/StellarBladeDemo', launchViaStore: true },
                },
                modloader: STELLAR_BLADE_UE4SS,
            },
            game: {
                platforms: { steam: { appId: '3489700', projectRoot: 'SB', exe: 'SB', launchViaStore: true } },
                modloader: STELLAR_BLADE_UE4SS,
            },
        },
    },
    {
        key: 'tekken8',
        name: 'Tekken 8',
        nexusSlug: 'tekken8',
        variants: {
            game: {
                platforms: { steam: { appId: '2385860', projectRoot: 'Polaris', exe: 'Polaris-Win64-Shipping' } },
                modloader: ue4ss({ required: false }),
            },
        },
    },
    {
        key: 'the-killing-antidote',
        name: 'The Killing Antidote',
        nexusSlug: 'thekillingantidote',
        variants: {
            game: {
                platforms: { steam: { appId: '2254890', projectRoot: 'TheKillingAntidote', exe: 'TheKillingAntidote' } },
                modloader: ue4ss({ required: false }),
            },
        },
    },
    {
        key: 'mgs-delta',
        name: 'MGS: Delta',
        nexusSlug: 'metalgearsoliddeltasnakeeater',
        appNexusModId: 43,
        variants: {
            game: {
                platforms: { steam: { appId: '2417610', projectRoot: 'MGSDelta', exe: 'MGSDelta' } },
                modloader: ue4ss({
                    channel: 'experimental',
                    version: undefined,
                    required: false,
                    patches: {
                        'MGSDelta/Binaries/Win64/ue4ss/UE4SS_Signatures/GUObjectArray.lua':
                            'https://raw.githubusercontent.com/mattdavida/MGS-Delta-UE4SS-Fix/refs/heads/main/UE4SS_Signatures/GUObjectArray.lua',
                    },
                }),
            },
        },
    },
];
