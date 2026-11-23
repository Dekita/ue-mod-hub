/** Version label without a leading "v" (the UI adds its own), e.g. "v1.2" → "1.2". */
export function cleanVersion(raw: string | null | undefined): string {
    return (raw ?? '').trim().replace(/^v+(?=\d)/i, '');
}

/** Nexus summaries are plain text but often carry `<br />` tags; turn those into spaces. */
export function cleanSummary(raw: string | null | undefined): string {
    return (raw ?? '')
        .replace(/<br\s*\/?>/gi, ' ')
        .replace(/\s{2,}/g, ' ')
        .trim();
}
