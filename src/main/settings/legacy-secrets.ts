/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/settings/legacy-secrets.ts
*
* Moves the Nexus key of the previous app version into encrypted storage, then removes the
* plaintext copy from the old file. Electron-free.
* Remove together with the migration code once PalHUB-era installs no longer need importing.
*
*/
import type { Logger } from '../core';
import { readLegacyStore, removeLegacyValue } from './legacy-store';
import { migrateLegacySecrets } from './migrate';
import type { SecretsStore } from './secrets';
import type { SettingsStore } from './store';

const STORE = '[dek.ue.appdata]';
const KEY_PATH = 'api-keys.nexus';

export interface LegacySecretsDeps {
    settings: Pick<SettingsStore, 'legacySecretsMigrated' | 'markLegacySecretsMigrated' | 'legacyKeyRemoved' | 'markLegacyKeyRemoved'>;
    secrets: Pick<SecretsStore, 'importLegacy' | 'hasStoredNexusKey' | 'nexusKeyRemoved' | 'persistent'>;
    userData: string;
    log: Logger;
}

/**
 * Run once per launch until both steps are done:
 *  1. import the old plaintext key (marked done only when the encrypted write succeeded);
 *  2. remove it from the old file, once a key is known to be in encrypted storage. The rest of
 *     that file is left as it was. A key that was never imported (it sits in another old file
 *     than the one read, or a key was already set) is not removed: it is the only copy.
 * Never throws.
 */
export function importLegacySecrets(deps: LegacySecretsDeps): void {
    const { settings, secrets, userData, log } = deps;
    if (settings.legacySecretsMigrated && settings.legacyKeyRemoved) return;
    try {
        // Whether an earlier launch did the import: its key was saved encrypted then, and may have been replaced since.
        const importedEarlier = settings.legacySecretsMigrated;
        const legacy = migrateLegacySecrets(readLegacyStore(userData, STORE));
        if (!importedEarlier) {
            if (secrets.importLegacy(legacy)) settings.markLegacySecretsMigrated();
            else log.warn('legacy secrets imported for this session only (they could not be saved encrypted); will retry next launch');
        }
        if (!settings.legacySecretsMigrated || settings.legacyKeyRemoved) return;
        // The plaintext copy goes only when it is not the last copy: a key is stored encrypted
        // (the imported one, or one the user set since). Or when nobody wants a copy any more: an
        // earlier launch imported it and the user has signed out since (encrypted storage was read
        // and holds no key), which must not leave the key behind in plain text for good.
        const signedOut = importedEarlier && secrets.nexusKeyRemoved;
        if (legacy.nexusKey !== null && !secrets.hasStoredNexusKey() && !signedOut) {
            log.warn('the previous version left a Nexus key in its settings file and none is stored encrypted; leaving that file as it is');
            return;
        }
        // A plaintext key is removed only where it was imported and saved: the very key that is now
        // stored encrypted, or the one an earlier launch imported from this file (replaced since).
        // Any other is a key nothing ever read: one in the profile folder of a still older version
        // (only the first file found is imported from), or one skipped because a key was already
        // set. Removing that would delete the only copy, so its file is left as it is, for good.
        let kept = 0;
        const changed = removeLegacyValue(userData, STORE, KEY_PATH, ({ value, imported }) => {
            const key = migrateLegacySecrets({ [KEY_PATH]: value }).nexusKey;
            // not a usable key (empty, far too short): nothing to lose
            if (key === null) return true;
            if (secrets.hasStoredNexusKey(key) || (importedEarlier && imported)) return true;
            kept++;
            return false;
        });
        if (changed.length > 0) log.info(`removed the plaintext Nexus key from ${changed.length} file(s) of the previous version`);
        if (kept > 0) log.warn(`left a Nexus key in ${kept} file(s) of the previous version: it was never imported, so it is the only copy`);
        settings.markLegacyKeyRemoved();
    } catch (error) {
        log.warn('could not import legacy secrets', error);
    }
}
