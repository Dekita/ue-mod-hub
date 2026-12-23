/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/lib/format.ts
* 
* Locale-aware helpers that format byte sizes, numbers and dates for display. Pass the active
* locale from `useI18n().locale`.
* 
*/

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const;

const formatters = new Map<string, Intl.NumberFormat>();
/** One Intl.NumberFormat per locale and options (building one is far slower than formatting). */
function numberFormat(locale: string, options?: Intl.NumberFormatOptions): Intl.NumberFormat {
    const key = `${locale}|${options ? JSON.stringify(options) : ''}`;
    let format = formatters.get(key);
    if (!format) {
        format = new Intl.NumberFormat(locale, options);
        formatters.set(key, format);
    }
    return format;
}

export function formatBytes(bytes: number, locale = 'en'): string {
    if (!Number.isFinite(bytes) || bytes < 0) return '—';
    let value = bytes;
    let unit = 0;
    while (value >= 1024 && unit < UNITS.length - 1) {
        value /= 1024;
        unit++;
    }
    const digits = unit === 0 || value >= 100 ? 0 : 1;
    return `${numberFormat(locale, { maximumFractionDigits: digits }).format(value)} ${UNITS[unit]}`;
}

export function formatNumber(value: number, locale = 'en'): string {
    return numberFormat(locale).format(value);
}

/** 12.3K style. */
export function formatCompact(value: number, locale = 'en'): string {
    return numberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(value);
}

export function formatPercent(fraction: number, locale = 'en'): string {
    return numberFormat(locale, { style: 'percent', maximumFractionDigits: 0 }).format(fraction);
}

export function formatDate(iso: string | null | undefined, locale = 'en'): string {
    if (!iso) return '—';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '—';
    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(date);
}

export function formatDateTime(iso: string | null | undefined, locale = 'en'): string {
    if (!iso) return '—';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '—';
    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

const DIVISIONS: [number, Intl.RelativeTimeFormatUnit][] = [
    [60, 'second'],
    [60, 'minute'],
    [24, 'hour'],
    [7, 'day'],
    [4.34524, 'week'],
    [12, 'month'],
    [Number.POSITIVE_INFINITY, 'year'],
];

/** "3 minutes ago" / "in 2 days". */
export function formatRelative(iso: string | null | undefined, locale = 'en', now = Date.now()): string {
    if (!iso) return '—';
    const time = new Date(iso).getTime();
    if (Number.isNaN(time)) return '—';
    let duration = (time - now) / 1000;
    const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
    for (const [amount, unit] of DIVISIONS) {
        if (Math.abs(duration) < amount) return rtf.format(Math.round(duration), unit);
        duration /= amount;
    }
    return '—';
}
