/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/net/index.ts
* 
* Creates the core download service on top of the downloader using Electron's net.request.
* 
*/
import type { Core, DownloadService } from '../core';
import { createDownloader, sweepStaleParts } from './download';
import { electronFetch } from './electron-fetch';
import { proxyGate } from '../settings/proxy';

/**
 * Downloads run on Chromium's network stack (net.request, see electron-fetch.ts), so they use the
 * proxy chosen in App Options like every other request. Not net.fetch: it rejects
 * `redirect: 'manual'`, and the downloader follows redirects by hand so every hop is checked
 * against the https-only rule.
 */
export function createDownloadService(core: Pick<Core, 'logger' | 'settings'>): DownloadService {
    const log = core.logger.child('net');
    // Once per start, in the background: part files in the cache folder that a closed or crashed
    // app left behind.
    void sweepStaleParts(core.settings.get().cacheDir).then(
        (removed) => {
            if (removed.length > 0) log.info(`removed ${removed.length} unfinished download(s) left in the cache folder`);
        },
        (error: unknown) => log.warn('could not look for unfinished downloads in the cache folder', error),
    );
    return createDownloader({
        // Each request waits for that proxy to be in place, and is refused while it could not be applied.
        fetch: (input, init) => proxyGate.ready().then(() => electronFetch(input, init)),
        logger: log,
        userAgent: `UE-Mod-Hub (${process.platform}; Node ${process.versions.node})`,
    });
}

export { displayUrl } from './http';
