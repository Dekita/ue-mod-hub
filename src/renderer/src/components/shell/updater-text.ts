/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/shell/updater-text.ts
* 
* Turns the app updater state into the status text shown to the user.
* 
*/
import type { UpdaterState } from '@shared/types';
import type { TFunction } from '@/i18n';
import { formatPercent } from '@/lib/format';

/** One line describing the updater's state, the same wherever it is shown (banner, About, Settings). */
export function updaterStatusText(state: Pick<UpdaterState, 'phase' | 'availableVersion' | 'progress' | 'error'>, t: TFunction, locale: string): string {
    const version = state.availableVersion ?? '';
    switch (state.phase) {
        case 'available':
            return t('updater.available', { version });
        case 'downloading':
            return t('updater.downloading', { percent: formatPercent(state.progress ?? 0, locale) });
        case 'ready':
            return t('updater.ready', { version });
        case 'error':
            return t('updater.error', { error: state.error ?? t('common.unknown') });
        default:
            return t(`updater.${state.phase}`);
    }
}
