/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/lib/cn.ts
* 
* Joins class names with clsx so a caller's className can override component defaults.
* 
*/
import clsx from 'clsx';
import type { ClassValue } from 'clsx';

/** Joins class names (clsx). Components put caller `className` last so it wins. */
export function cn(...values: ClassValue[]): string {
    return clsx(values);
}
