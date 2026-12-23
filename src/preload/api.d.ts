/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/preload/api.d.ts
* 
* Declares the global window.api type exposed to the renderer by the preload script.
* 
*/
import type { PreloadApi } from '@shared/contract';

declare global {
    interface Window {
        api: PreloadApi;
    }
}

export {};
