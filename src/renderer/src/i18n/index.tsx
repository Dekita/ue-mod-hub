/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/i18n/index.tsx
* 
* Small typed i18n: a provider and the useI18n hook that translate keys with interpolation,
* plurals and English fallback.
* 
*   const { t } = useI18n();
*   t('settings.title')                         // plain
*   t('logs.lineCount', { count: 12 })          // plural: leaf is { one, other, ... }
*   t('updater.available', { version: '1.2' })  // interpolation: "{version}"
* 
* Keys are checked at compile time against the English base locale. Missing keys in other locales
* fall back to English; a key missing everywhere renders as the key itself. The `dev` locale shows
* every key itself (English formatting, dev builds only), to find which key a piece of text comes from.
* `{app}` and `{nexus}` are always available as interpolation variables.
* Numbers are formatted for the locale ("1,200"), except identifiers: placeholders named `id` or
* ending in `Id` (`{modId}`, `{fileId}`) are inserted as-is, so mod #12345 never reads "#12,345".
* 
*/
import { createContext, useContext, useMemo } from 'react';
import type { ReactNode } from 'react';
import { en } from './locales/en';

/** Leaf that varies by count (Intl.PluralRules categories). `other` is required. */
export interface PluralMessage {
    zero?: string;
    one?: string;
    two?: string;
    few?: string;
    many?: string;
    other: string;
}

type Widen<T> = T extends string ? string : T extends PluralMessage ? PluralMessage : { [K in keyof T]: Widen<T[K]> };
type DeepPartial<T> = T extends string | PluralMessage ? T : { [K in keyof T]?: DeepPartial<T[K]> };

export type Messages = Widen<typeof en>;
export type LocaleMessages = DeepPartial<Messages>;

type Leaves<T, P extends string = ''> = {
    [K in keyof T & string]: T[K] extends string | PluralMessage ? `${P}${K}` : Leaves<T[K], `${P}${K}.`>;
}[keyof T & string];

/** Every valid translation key, e.g. 'settings.nexus.title'. */
export type MessageKey = Leaves<typeof en>;
export type MessageVars = Record<string, string | number | null | undefined>;
export type TFunction = (key: MessageKey, vars?: MessageVars) => string;

/** Registered locales. Add a file under ./locales and list it here. */
const LOCALES: Record<string, { label: string; messages: LocaleMessages }> = {
    en: { label: 'English', messages: en },
};

export const AVAILABLE_LOCALES = Object.entries(LOCALES).map(([id, { label }]) => ({ id, label }));

/** Shows the keys instead of the text. Dev builds only: elsewhere it reads as English. */
export const DEV_LOCALE = 'dev';

/** Picks the best registered locale for a requested tag ('en-GB' → 'en'). */
export function resolveLocale(requested: string | null | undefined): string {
    if (!requested) return 'en';
    if ((requested === DEV_LOCALE && import.meta.env.DEV) || LOCALES[requested]) return requested;
    const base = requested.split(/[-_]/)[0]?.toLowerCase();
    return base && LOCALES[base] ? base : 'en';
}

function lookup(messages: unknown, key: string): string | PluralMessage | undefined {
    let node: unknown = messages;
    for (const part of key.split('.')) {
        if (node === null || typeof node !== 'object') return undefined;
        node = (node as Record<string, unknown>)[part];
    }
    if (typeof node === 'string') return node;
    if (node && typeof node === 'object' && typeof (node as PluralMessage).other === 'string') return node as PluralMessage;
    return undefined;
}

/** Narrows a runtime string (e.g. built from data) to a known translation key. */
export function isMessageKey(key: string): key is MessageKey {
    return lookup(en, key) !== undefined;
}

const BASE_VARS: MessageVars = { app: en.app.name, nexus: en.app.nexus };
/** Placeholders holding identifiers, which are never number-formatted. */
const isIdPlaceholder = (name: string) => name === 'id' || name.endsWith('Id');
const pluralRulesCache = new Map<string, Intl.PluralRules>();

function pluralRules(locale: string): Intl.PluralRules {
    let rules = pluralRulesCache.get(locale);
    if (!rules) {
        rules = new Intl.PluralRules(locale);
        pluralRulesCache.set(locale, rules);
    }
    return rules;
}

/** Translates outside React (e.g. in mutation callbacks). Prefer `useI18n().t` in components. */
export function translate(locale: string, key: MessageKey, vars?: MessageVars): string {
    const id = resolveLocale(locale);
    if (id === DEV_LOCALE) return key;
    const entry = lookup(LOCALES[id]?.messages, key) ?? lookup(en, key);
    if (entry === undefined) return key;
    const all: MessageVars = { ...BASE_VARS, ...vars };
    let template: string;
    if (typeof entry === 'string') template = entry;
    else {
        const count = Number(all.count ?? 0);
        const category = count === 0 && entry.zero !== undefined ? 'zero' : pluralRules(id).select(count);
        template = entry[category] ?? entry.other;
    }
    return template.replace(/\{(\w+)\}/g, (match, name: string) => {
        const value = all[name];
        if (value === undefined || value === null) return match;
        return typeof value === 'number' && !isIdPlaceholder(name) ? new Intl.NumberFormat(id).format(value) : String(value);
    });
}

interface I18nValue {
    /** Locale for formatting numbers and dates ('en' while the `dev` locale shows keys). */
    locale: string;
    t: TFunction;
}

const I18nContext = createContext<I18nValue>({ locale: 'en', t: (key, vars) => translate('en', key, vars) });

export function I18nProvider({ locale, children }: { locale: string | null | undefined; children: ReactNode }) {
    const resolved = resolveLocale(locale);
    const value = useMemo<I18nValue>(() => ({ locale: resolved === DEV_LOCALE ? 'en' : resolved, t: (key, vars) => translate(resolved, key, vars) }), [resolved]);
    return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
    return useContext(I18nContext);
}
