/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/NotFoundPage.tsx
* 
* Renders the empty-state page shown for unknown routes with a link back to the Play screen.
* 
*/
import { BlockLink, EmptyState } from '@/components/ui';
import { Page } from '@/components/shell/Page';
import { useI18n } from '@/i18n';

export function NotFoundPage() {
    const { t } = useI18n();
    return (
        <Page>
            <EmptyState title={t('errors.notFound')} action={<BlockLink to="/play" size="sm" title={t('errors.goHome')} />} />
        </Page>
    );
}
