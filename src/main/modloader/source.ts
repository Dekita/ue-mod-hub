import { z } from 'zod';
import { AppError } from '@shared/errors';
import type { ModloaderSpec } from '@shared/types';
import type { DownloadService } from '../core';

export const UE4SS_RELEASES = 'https://github.com/UE4SS-RE/RE-UE4SS/releases';
export const UE4SS_EXPERIMENTAL_API = 'https://api.github.com/repos/UE4SS-RE/RE-UE4SS/releases/tags/experimental-latest';

export interface ModloaderSource {
    url: string;
    /** Version label recorded at install time. */
    version: string;
    /** Cache file name. */
    fileName: string;
}

const releaseSchema = z.object({
    tag_name: z.string().optional(),
    assets: z.array(z.object({ name: z.string(), browser_download_url: z.string() })),
});

export function requireHttps(url: string, what: string): URL {
    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        throw new AppError('INVALID_ARGS', `${what} is not a valid link`);
    }
    if (parsed.protocol !== 'https:') throw new AppError('FORBIDDEN', `${what} must be an https link`);
    return parsed;
}

export function safeFileName(url: URL, fallback: string): string {
    const last = decodeURIComponent(url.pathname.split('/').pop() ?? '');
    const cleaned = last.replace(/[^\w.\-]+/g, '_').replace(/^\.+/, '');
    return cleaned || fallback;
}

/** Same asset test the previous app used for the experimental release. */
export function isExperimentalAsset(name: string): boolean {
    return /\.zip$/i.test(name) && (name.startsWith('UE4SS_v') || name.includes('zDEV'));
}

export async function resolveModloaderSource(spec: ModloaderSpec, downloads: DownloadService, signal?: AbortSignal): Promise<ModloaderSource> {
    switch (spec.channel) {
        case 'stable': {
            const version = spec.version;
            if (!version || !/^[\w.\-]+$/.test(version)) throw new AppError('INTERNAL', 'No UE4SS version configured for this game');
            const fileName = `UE4SS_${version}.zip`;
            return { url: `${UE4SS_RELEASES}/download/${version}/${fileName}`, version, fileName };
        }
        case 'experimental': {
            let text: string;
            try {
                text = await downloads.text(UE4SS_EXPERIMENTAL_API, { signal, headers: { Accept: 'application/vnd.github+json' }, maxBytes: 2_000_000 });
            } catch (error) {
                const appError = AppError.from(error);
                if (appError.code === 'CANCELLED') throw appError;
                throw new AppError('NETWORK', `Could not look up the latest experimental UE4SS: ${appError.message}`, { cause: error });
            }
            let release: z.infer<typeof releaseSchema>;
            try {
                release = releaseSchema.parse(JSON.parse(text));
            } catch (error) {
                throw new AppError('NETWORK', 'GitHub returned an unexpected response for the experimental UE4SS release', { cause: error });
            }
            const asset = release.assets.find((a) => isExperimentalAsset(a.name));
            if (!asset) throw new AppError('NOT_FOUND', 'The experimental UE4SS release has no suitable zip file');
            const url = requireHttps(asset.browser_download_url, 'The UE4SS download');
            const fileName = safeFileName(url, 'UE4SS_experimental.zip');
            return { url: url.toString(), version: fileName.replace(/^UE4SS_/i, '').replace(/\.zip$/i, ''), fileName };
        }
        case 'custom': {
            if (!spec.url) throw new AppError('INTERNAL', 'No UE4SS download configured for this game');
            const url = requireHttps(spec.url, 'The UE4SS download');
            const fileName = safeFileName(url, 'UE4SS_custom.zip');
            return { url: url.toString(), version: spec.version ?? fileName.replace(/\.zip$/i, ''), fileName: `custom_${fileName}` };
        }
    }
}
