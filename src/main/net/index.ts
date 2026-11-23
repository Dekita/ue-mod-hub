import type { Core, DownloadService } from '../core';
import { notImplemented } from '../base/stub';

export function createDownloadService(_core: Core): DownloadService {
    return notImplemented('downloads');
}
