/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/base/file-names.ts
*
* Windows file name rules shared by the archive checks and the helpers that turn untrusted names
* into safe file and folder names.
*
*/

/** Device names Windows reserves in any folder, with or without an extension ("nul.txt" too). */
export const WINDOWS_RESERVED_NAME = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)$/i;
/** Characters Windows does not allow in a file name (path separators are handled by the callers). */
export const WINDOWS_INVALID_CHARS = /[<>:"|?*\u0000-\u001f]/;

/** True when `name` (one path segment) would open a device instead of a file on Windows. */
export function isWindowsReservedName(name: string): boolean {
    return WINDOWS_RESERVED_NAME.test(name.split('.')[0]?.trimEnd() ?? '');
}

/**
 * A file's extension, lower case and without the dot: "Mods/A.PAK" → "pak". Empty when it has none
 * (a dot file such as ".gitignore" included). Either path separator.
 */
export function extOf(path: string): string {
    const name = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
    const dot = name.lastIndexOf('.');
    return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}
