import type { ArchiveService, Core } from '../core';
import { notImplemented } from '../base/stub';

export function createArchiveService(_core: Pick<Core, 'logger'>): ArchiveService {
    return notImplemented('archives');
}
