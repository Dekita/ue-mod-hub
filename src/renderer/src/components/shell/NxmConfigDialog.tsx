/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/shell/NxmConfigDialog.tsx
*
* The prompt for an nxm link whose file Nexus lists as a game config (a game.json): installs it as
* one, no game needed.
*
*/
import type { NxmRequest } from '@shared/types';
import { BlockButton, Facts, Inset } from '@/components/ui';
import { PlainText } from '@/components/safe';
import { useI18n } from '@/i18n';
import { NxmDialogShell, useNxmConfigInstall, useNxmLink } from './NxmDialogShell';

export function NxmConfigDialog({ request, waiting }: { request: NxmRequest; waiting: number }) {
    const { t } = useI18n();
    const { close, cancel: onCancel, failed } = useNxmLink(request);
    const install = useNxmConfigInstall(request.token, close, failed);
    return (
        <NxmDialogShell
            title={t('configs.nxm.title')}
            description={t('configs.nxm.body')}
            waiting={waiting}
            busy={install.isPending}
            onCancel={onCancel}
            actions={<BlockButton size="md" variant="accent" title={t('configs.nxm.install')} subtitle={t('configs.nxm.installSub')} loading={install.isPending} onClick={() => install.mutate()} />}
        >
            <Inset className="px-3.5 py-3">
                <Facts parts={[<PlainText key="slug" text={`nexusmods.com/${request.gameSlug}`} className="font-bold text-text" />, t('common.modNumber', { id: request.modId })]} />
            </Inset>
        </NxmDialogShell>
    );
}
