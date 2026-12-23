/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/onboarding/LinksStep.tsx
* 
* Onboarding step that lets the user opt in to nxm link handling and Discord presence.
* 
*/
import { Rule, SettingRow, Switch } from '@/components/ui';
import { useSettings, useUpdateSettings } from '@/data';
import { useI18n } from '@/i18n';

/** Step 3 (optional): nxm links and Discord status. */
export function LinksStep() {
    const { t } = useI18n();
    const settings = useSettings().data;
    const { update } = useUpdateSettings();
    return (
        <>
            <p className="leading-relaxed text-text">{t('onboarding.links.description')}</p>
            <div className="flex flex-col">
                <SettingRow
                    className="py-3"
                    title={t('settings.integrations.nxm')}
                    description={t('settings.integrations.nxmDescription')}
                    control={(p) => <Switch {...p} checked={settings?.integrations.nxmLinks ?? false} onCheckedChange={(v) => update({ integrations: { nxmLinks: v } })} />}
                />
                <Rule />
                <SettingRow
                    className="py-3"
                    title={t('settings.integrations.discord')}
                    description={t('settings.integrations.discordDescription')}
                    control={(p) => <Switch {...p} checked={settings?.integrations.discordRpc ?? false} onCheckedChange={(v) => update({ integrations: { discordRpc: v } })} />}
                />
            </div>
        </>
    );
}
