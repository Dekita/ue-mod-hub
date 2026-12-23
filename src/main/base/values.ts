/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/base/values.ts
* 
* Provides small value validation helpers for ids, https URLs and plain record checks.
* 
* Small checks for untrusted values (API responses, legacy files, links).
* 
*/

/** Largest id accepted from outside (Nexus mod/file ids are 32-bit). */
export const MAX_ID = 2_147_483_647;

/** The value when it is an https URL, else null. */
export function httpsOrNull(value: string | null | undefined): string | null {
    if (!value) return null;
    try {
        return new URL(value).protocol === 'https:' ? value : null;
    } catch {
        return null;
    }
}

/** A positive id written as plain digits ("12", 12), else null. "1e3", "0x1", "-1" and "" are refused. */
export function positiveId(raw: string | number | null | undefined): number | null {
    if (raw === null || raw === undefined) return null;
    const text = String(raw).trim();
    if (!/^\d{1,10}$/.test(text)) return null;
    const value = Number(text);
    return value > 0 && value <= MAX_ID ? value : null;
}

/** A plain object (not null, not an array). */
export function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
