/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/shell/activity-toast.ts
* 
* The "… started · Open Activity" toast shown when a background job begins; its action opens the
* activity panel.
* 
*/
import { toast } from '@/components/ui/Toast';
import type { ToastOptions } from '@/components/ui/Toast';
import { openActivity } from '@/data/stores';
import type { TFunction } from '@/i18n';

/** Toast action that opens the Activity dialog. */
export const activityAction = (t: TFunction): NonNullable<ToastOptions['action']> => ({ label: t('activity.open'), onClick: openActivity });

/** Info toast for a job that just started, with a button to watch it in Activity. */
export function toastJobStarted(t: TFunction, title: string, options: Omit<ToastOptions, 'action'> = {}): void {
    toast.info(title, { ...options, action: activityAction(t) });
}
