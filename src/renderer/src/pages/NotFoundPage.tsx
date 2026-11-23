import { Compass, Home } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button, EmptyState } from '@/components/ui';
import { Page } from '@/components/shell/Page';
import { useT } from '@/i18n';

export function NotFoundPage() {
    const t = useT();
    return (
        <Page>
            <EmptyState
                icon={Compass}
                title={t('errors.notFound')}
                action={
                    <Button asChild>
                        <Link to="/play">
                            <Home className="size-4" aria-hidden />
                            {t('errors.goHome')}
                        </Link>
                    </Button>
                }
            />
        </Page>
    );
}
