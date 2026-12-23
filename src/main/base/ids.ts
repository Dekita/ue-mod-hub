/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/base/ids.ts
* 
* Builds the managed game id string in the format the previous app stored.
* 
*/
/** `${gameKey}.${platform}.${variant}` — the id format the previous app stored in `games.active`. */
export function managedGameId(gameKey: string, platform: string, variant: string): string {
    return `${gameKey}.${platform}.${variant}`;
}
