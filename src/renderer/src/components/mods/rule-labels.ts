/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/mods/rule-labels.ts
* 
* Maps install rule ids to readable translated labels for display.
* 
*/
import type { TFunction } from '@/i18n';
import type { MessageKey } from '@/i18n';

const BUILTIN: Record<string, MessageKey> = {
    'builtin:pak': 'mods.rules.pak',
    'builtin:pak-logic': 'mods.rules.pakLogic',
    'builtin:pak-config': 'mods.rules.pakConfig',
    'builtin:pak-config-logic': 'mods.rules.pakConfig',
    'builtin:movie': 'mods.rules.movie',
    'builtin:splash': 'mods.rules.splash',
    'builtin:ue4ss-mod': 'mods.rules.ue4ssMod',
    'builtin:dna-mod': 'mods.rules.dnaMod',
    'builtin:dna-patch': 'mods.rules.dnaPatch',
};

/** Readable name of the install rule that placed a file (see PlacedFile.rule). */
export function ruleLabel(t: TFunction, rule: string): string {
    const builtin = BUILTIN[rule];
    if (builtin) return t(builtin);
    if (rule === 'root:project') return t('mods.rules.projectFolder');
    if (rule.startsWith('root:')) return t('mods.rules.folder', { folder: rule.slice(5) });
    if (rule.startsWith('explicit:')) return t('mods.rules.explicit');
    return t('mods.rules.game', { rule });
}
