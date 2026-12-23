/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/base/endpoints.ts
* 
* Holds the project's own public service ids and endpoint URLs in one place.
* 
* The project's own services and ids, in one place. None of these are secrets: the Discord
* application id is public, and the endpoints take no credentials.
* 
*/

/** Discord application id used for rich presence (same as the previous app). */
export const DISCORD_CLIENT_ID = '1330098254653816842';

/** Anonymous active-user counter (install uuid + app version; see settings integrations.userCount). */
export const USER_COUNT_URL = 'https://dekitarpg.com/api/ping/ue-mod-hub';

/**
 * The index of the game configs anyone can get (see games/catalog/config-index.ts). The same file
 * ships with the app as its fallback: resources/config-index.json on the default branch.
 */
export const CONFIG_INDEX_URL = 'https://raw.githubusercontent.com/dekita/ue-mod-hub/master/resources/config-index.json';
