/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/base/events.ts
* 
* Event bus that broadcasts main-process events to every open window.
* 
*/
import { BrowserWindow } from 'electron';
import { IPC_EVENT_CHANNEL } from '@shared/contract';
import type { EventBus } from '../core';

/** Broadcasts to every live window; safe to call when none exist. */
export function createEventBus(): EventBus {
    return {
        emit(event, payload) {
            for (const window of BrowserWindow.getAllWindows()) {
                if (window.isDestroyed() || window.webContents.isDestroyed()) continue;
                window.webContents.send(IPC_EVENT_CHANNEL, event, payload);
            }
        },
    };
}
