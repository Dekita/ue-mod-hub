/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/shared/collections.ts
*
* The longest a collection's name, description, author and version may be: the same limits for the
* form that makes one, the command that saves it and the file someone else sends.
*
*/
export const COLLECTION_LIMITS = { name: 80, description: 2000, author: 60, version: 30 } as const;
