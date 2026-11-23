/** Long-form documents bundled at build time (?raw imports), by locale with English fallback. */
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

/** The repository CHANGELOG.md without its leading TODO section. */
export function getChangelog(): string {
    const firstRelease = changelog.search(/^#{2,3}\s*v\d/m);
    return firstRelease > 0 ? changelog.slice(firstRelease) : changelog;
}
