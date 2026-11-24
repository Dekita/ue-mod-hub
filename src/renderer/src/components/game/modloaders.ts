/**
 * Mod loader (UE4SS, DNA) presentation shared by Play, Settings, Mods and the nxm prompt:
 * names, compact summaries and which loaders a game is missing. Pure; no React.
 */
import type { InstalledMod, InstallTarget, ManagedGame, ModloaderKind, ModloaderStatus } from '@shared/types';
import type { FactPart } from '@/components/ui';
import type { TFunction } from '@/i18n';

/** Every loader kind, in the order the app presents them when it has no other order. */
export const MODLOADER_KINDS: readonly ModloaderKind[] = ['ue4ss', 'dna'];

/** "UE4SS mod loader" / "DNA mod loader". */
export const loaderName = (t: TFunction, kind: ModloaderKind) => t(`modloaders.kinds.${kind}.name`);
/** "UE4SS" / "DNA", for tight places ("UE4SS needed", "Install DNA"). */
export const loaderShort = (t: TFunction, kind: ModloaderKind) => t(`modloaders.kinds.${kind}.short`);
/** One-line explanation of what the loader is. */
export const loaderAbout = (t: TFunction, kind: ModloaderKind) => t(`modloaders.kinds.${kind}.about`);

export function loaderStatus(game: Pick<ManagedGame, 'modloaders'> | null | undefined, kind: ModloaderKind): ModloaderStatus | null {
    return game?.modloaders.find((m) => m.kind === kind) ?? null;
}

export function supportsLoader(game: Pick<ManagedGame, 'modloaders'> | null | undefined, kind: ModloaderKind): boolean {
    return loaderStatus(game, kind) !== null;
}

/** Loaders the game supports that are not installed. */
export function missingLoaders(game: Pick<ManagedGame, 'modloaders'>): Set<ModloaderKind> {
    return new Set(game.modloaders.filter((m) => m.state === 'notInstalled').map((m) => m.kind));
}

/** Required loaders the game is missing (mods "generally need" them). */
export function neededLoaders(game: Pick<ManagedGame, 'modloaders'>): ModloaderKind[] {
    return game.modloaders.filter((m) => m.required && m.state === 'notInstalled').map((m) => m.kind);
}

/**
 * The compact loader part of a facts line: "UE4SS v3.1.0-6 · DNA 1.2.0", "UE4SS needed",
 * "no UE4SS". Empty when the game supports no loader.
 */
export function loaderSummary(game: Pick<ManagedGame, 'modloaders'>, t: TFunction): FactPart[] {
    const parts: FactPart[] = [];
    for (const status of game.modloaders) {
        const loader = loaderShort(t, status.kind);
        if (status.state === 'installed') {
            parts.push(status.installedVersion ? t('modloaders.summary.version', { loader, version: status.installedVersion }) : t('modloaders.summary.installed', { loader }));
        } else if (status.required) {
            parts.push({ em: t('modloaders.summary.needed', { loader }) });
        }
    }
    if (parts.length === 0 && game.modloaders.length > 0) {
        const only = game.modloaders.length === 1 ? game.modloaders[0] : undefined;
        parts.push(only ? t('modloaders.summary.noneOne', { loader: loaderShort(t, only.kind) }) : t('modloaders.summary.none'));
    }
    return parts;
}

/** Which loader mods in `target` need, or null when they load by themselves. */
export function targetLoader(target: InstallTarget): ModloaderKind | null {
    if (target === 'ue4ssMods' || target === 'logicMods') return 'ue4ss';
    if (target === 'dnaMods' || target === 'dnaPatches') return 'dna';
    return null;
}

/** The loader a mod needs that the game supports but has not installed, else null. */
export function missingLoaderFor(mod: Pick<InstalledMod, 'target'>, missing: ReadonlySet<ModloaderKind>): ModloaderKind | null {
    const kind = targetLoader(mod.target);
    return kind && missing.has(kind) ? kind : null;
}

export interface LoaderWarning {
    kind: ModloaderKind;
    /** Mods for the game generally need it. */
    required: boolean;
    /** Installed mods that need it. */
    affected: number;
}

/**
 * Missing loaders worth a warning on the Mods screen: supported, not installed, and either
 * required by the game or needed by an installed mod. In the game's loader order.
 */
export function loaderWarnings(game: Pick<ManagedGame, 'modloaders'>, mods: readonly Pick<InstalledMod, 'target'>[]): LoaderWarning[] {
    const warnings: LoaderWarning[] = [];
    for (const status of game.modloaders) {
        if (status.state !== 'notInstalled') continue;
        const affected = mods.filter((m) => targetLoader(m.target) === status.kind).length;
        if (status.required || affected > 0) warnings.push({ kind: status.kind, required: status.required, affected });
    }
    return warnings;
}

/** A failed loader install, from the command or from its job. */
export interface LoaderFailure {
    code: string;
    message: string;
}

/** Friendly text for a failed loader install. */
export function loaderErrorText(failure: LoaderFailure, t: TFunction): string {
    switch (failure.code) {
        case 'NEXUS_PREMIUM_REQUIRED':
            return t('modloaders.errors.premium');
        case 'NEXUS_NO_KEY':
            return t('modloaders.errors.noKey');
        case 'NETWORK':
            return t('modloaders.errors.network');
        case 'IO':
            return t('modloaders.errors.io');
        default:
            return t('modloaders.errors.failed', { error: failure.message });
    }
}
