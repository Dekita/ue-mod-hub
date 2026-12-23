/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/base/external-links.ts
* 
* Validates links from the renderer and games service so only safe web and Steam links get opened.
* 
* Which links the app hands to the OS (pure: no Electron, so it can be tested).
* 
*/
import { AppError } from '@shared/errors';

/** Web protocols openExternal allows. */
const WEB_PROTOCOLS = new Set(['https:', 'http:']);
/** The one Steam link the app opens itself: starting a game by its numeric app id. */
const STEAM_LAUNCH = /^steam:\/\/rungameid\/\d{1,10}$/;

function parse(url: string): URL {
    try {
        return new URL(url);
    } catch {
        throw new AppError('INVALID_ARGS', 'Not a valid link');
    }
}

/**
 * A plain web link, normalised; anything else (steam://, file:, custom protocols) is refused.
 * This is the check for links coming from the renderer or from page content.
 */
export function checkWebLink(url: string): string {
    const parsed = parse(url);
    if (!WEB_PROTOCOLS.has(parsed.protocol)) throw new AppError('FORBIDDEN', `Links of type "${parsed.protocol}" are not opened`);
    return parsed.toString();
}

/** `steam://rungameid/<digits>`, the games service's store launch; nothing else gets through. */
export function checkSteamLaunchLink(url: string): string {
    if (!STEAM_LAUNCH.test(url)) throw new AppError('FORBIDDEN', 'Only Steam game launches are opened');
    return url;
}
