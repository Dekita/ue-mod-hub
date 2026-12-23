/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/modloader/ini.ts
* 
* Parses and edits UE4SS-settings.ini while preserving comments, ordering and line endings.
* 
* Line-preserving INI editing for UE4SS-settings.ini. Comments, blank lines, ordering, unknown lines and
* line endings are kept; only the value part of touched keys changes. Section and key names match
* case-insensitively. Lines before the first section belong to the "" section.
* 
*/
import { AppError } from '@shared/errors';
import type { Ue4ssSettings } from '@shared/types';

const SECTION = /^\s*\[([^\]]*)\]\s*$/;
const KEY_VALUE = /^(\s*)([^;#=\s][^=]*?)(\s*=\s*)(.*?)(\s*)$/;

/** Sections and keys are built on objects without a prototype, so a `[__proto__]` section is only a name. */
export function parseIni(text: string): Ue4ssSettings {
    const result = Object.create(null) as Ue4ssSettings;
    const bare = (): Record<string, string> => Object.create(null) as Record<string, string>;
    let section = '';
    for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
        const header = SECTION.exec(line);
        if (header) {
            section = (header[1] ?? '').trim();
            result[section] ??= bare();
            continue;
        }
        if (/^\s*[;#]/.test(line)) continue;
        const pair = KEY_VALUE.exec(line);
        if (!pair) continue;
        (result[section] ??= bare())[(pair[2] ?? '').trim()] = pair[4] ?? '';
    }
    return result;
}

export type IniValue = string | number | boolean;

export function formatIniValue(value: IniValue): string {
    const text = String(value);
    if (/[\r\n]/.test(text)) throw new AppError('INVALID_ARGS', 'Setting values cannot contain line breaks');
    return text;
}

/** Splits "Section.Key" at the first dot. */
export function splitSettingKey(path: string): { section: string; key: string } {
    const dot = path.indexOf('.');
    const section = path.slice(0, dot).trim();
    const key = path.slice(dot + 1).trim();
    if (dot <= 0 || !section || !key) throw new AppError('INVALID_ARGS', `Invalid setting name "${path}" (expected "Section.Key")`);
    return { section, key };
}

/**
 * Applies "Section.Key" → value updates. Existing keys are rewritten in place inside their own section;
 * missing keys are added after the last key line of their section; missing sections are appended.
 */
export function updateIni(text: string, values: Record<string, IniValue>): string {
    const bom = text.startsWith('\uFEFF') ? '\uFEFF' : '';
    const body = bom ? text.slice(1) : text;
    const eol = body.includes('\r\n') ? '\r\n' : '\n';
    const endsWithNewline = body.length > 0 && /\r?\n$/.test(body);
    const lines = body.split(/\r?\n/);
    if (endsWithNewline) lines.pop();

    const pending = new Map<string, { section: string; key: string; value: string; done: boolean }>();
    for (const [path, raw] of Object.entries(values)) {
        const { section, key } = splitSettingKey(path);
        pending.set(`${section.toLowerCase()}\u0000${key.toLowerCase()}`, { section, key, value: formatIniValue(raw), done: false });
    }

    // Pass 1: rewrite existing keys and remember where each section's last key line is.
    const lastLineOfSection = new Map<string, number>();
    let section = '';
    lines.forEach((line, index) => {
        const header = SECTION.exec(line);
        if (header) {
            section = (header[1] ?? '').trim().toLowerCase();
            if (!lastLineOfSection.has(section)) lastLineOfSection.set(section, index);
            return;
        }
        if (/^\s*[;#]/.test(line)) return;
        const pair = KEY_VALUE.exec(line);
        if (!pair) return;
        lastLineOfSection.set(section, index);
        const update = pending.get(`${section}\u0000${(pair[2] ?? '').trim().toLowerCase()}`);
        if (!update) return;
        lines[index] = `${pair[1] ?? ''}${pair[2] ?? ''}${pair[3] ?? ''}${update.value}${pair[5] ?? ''}`;
        update.done = true;
    });

    // Pass 2: insert missing keys into existing sections (bottom-up keeps indices valid), then new sections.
    const inserts = new Map<number, string[]>();
    const newSections = new Map<string, { name: string; lines: string[] }>();
    for (const update of pending.values()) {
        if (update.done) continue;
        const line = `${update.key} = ${update.value}`;
        const at = lastLineOfSection.get(update.section.toLowerCase());
        if (at !== undefined) {
            const list = inserts.get(at) ?? [];
            list.push(line);
            inserts.set(at, list);
        } else {
            const entry = newSections.get(update.section.toLowerCase()) ?? { name: update.section, lines: [] };
            entry.lines.push(line);
            newSections.set(update.section.toLowerCase(), entry);
        }
    }
    for (const at of [...inserts.keys()].sort((a, b) => b - a)) lines.splice(at + 1, 0, ...(inserts.get(at) ?? []));
    for (const { name, lines: added } of newSections.values()) {
        if (lines.length > 0 && lines[lines.length - 1]?.trim() !== '') lines.push('');
        lines.push(`[${name}]`, ...added);
    }

    return bom + lines.join(eol) + (endsWithNewline || newSections.size > 0 ? eol : '');
}
