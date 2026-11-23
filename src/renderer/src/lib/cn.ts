import clsx from 'clsx';
import type { ClassValue } from 'clsx';

/** Joins class names (clsx). Components put caller `className` last so it wins. */
export function cn(...values: ClassValue[]): string {
    return clsx(values);
}
