import type { Core, DownloadService } from '../core';
import { createDownloader } from './download';

export function createDownloadService(core: Core): DownloadService {
    return createDownloader({
        logger: core.logger.child('net'),
        userAgent: `UE-Mod-Hub (${process.platform}; Node ${process.versions.node})`,
    });
}

export { displayUrl } from './http';
