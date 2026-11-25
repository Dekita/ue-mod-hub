import { BlockLink, EmptyState } from '@/components/ui';
import { Page } from '@/components/shell/Page';
import { useT } from '@/i18n';

export function NotFoundPage() {
    const t = useT();
    return (
        <Page>
            <EmptyState title={t('errors.notFound')} action={<BlockLink to="/play" size="sm" title={t('errors.goHome')} />} />
        </Page>
    );
}
