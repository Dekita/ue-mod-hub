/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/modloader/testing/fixtures.ts
* 
* Test helpers for the modloader module, such as building a resolved game.
* 
* Test helpers for the mod loader module. Only imported by tests.
* 
*/
import type { GameDefinition, ModloaderSpec, NexusState, Platform, Variant } from '@shared/types';
import type { ResolvedGame } from '../../core';
import { buildGamePaths } from '../../games/game-paths';
import { targetFor } from '../../games/validate';

export async function resolvedGame(definition: GameDefinition, variant: Variant, platform: Platform, path: string, specs?: ModloaderSpec[]): Promise<ResolvedGame> {
    const target = targetFor(definition, variant, platform)!;
    return {
        id: `${definition.key}.${platform}.${variant}`,
        gameKey: definition.key,
        name: definition.name,
        nexusSlug: definition.nexusSlug,
        definition,
        target,
        platform,
        variant,
        modloaderSpecs: specs ?? definition.variants[variant]?.modloaders ?? [],
        paths: await buildGamePaths(path, platform, target),
        buildId: null,
    };
}

/** GitHub API response for one release; assets download from github.com/o/r. */
export const release = (tag: string, ...assets: string[]): string =>
    JSON.stringify({
        tag_name: tag,
        assets: assets.map((name) => ({ name, browser_download_url: `https://github.com/o/r/releases/download/${tag}/${name}` })),
    });

export const nexusState = (premium: boolean, hasKey = true): NexusState => ({
    hasKey,
    account: hasKey ? { userId: 1, name: 'u', isPremium: premium, isSupporter: false, avatarUrl: null } : null,
    rateLimits: null,
});
