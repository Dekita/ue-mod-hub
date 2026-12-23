/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/content/index.ts
* 
* Long-form documents bundled at build time (?raw imports), by locale with English fallback.
* 
*/
import changelog from '../../../../CHANGELOG.md?raw';
import privacyEn from './privacy.en.md?raw';
import termsEn from './terms.en.md?raw';

const DOCS = {
    privacy: { en: privacyEn } as Record<string, string>,
    terms: { en: termsEn } as Record<string, string>,
};

export function getDocument(name: keyof typeof DOCS, locale: string): string {
    return DOCS[name][locale] ?? DOCS[name].en ?? '';
}

/** The repository CHANGELOG.md. */
export function getChangelog(): string {
    return changelog;
}
