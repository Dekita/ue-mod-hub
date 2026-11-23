import { useState } from 'react';
import { AlertTriangle, ArrowDownCircle, RefreshCw, Sparkles, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button, IconButton, ProgressBar } from '@/components/ui';
import { useCommandMutation, useUpdaterState } from '@/data';
import { formatPercent } from '@/lib/format';
import { useI18n } from '@/i18n';

/** Slim banner at the top of the content area while an update is available/downloading/ready. */
export function UpdateBanner() {
    const { t, locale } = useI18n();
    const state = useUpdaterState().data;
    const install = useCommandMutation('updater.install');
    const check = useCommandMutation('updater.check');
    const [hiddenFor, setHiddenFor] = useState<string | null>(null);

    if (!state) return null;
    const { phase } = state;
    if (phase !== 'available' && phase !== 'downloading' && phase !== 'ready' && phase !== 'error') return null;
    const hideKey = `${phase}:${state.availableVersion ?? ''}`;
    if (hiddenFor === hideKey) return null;

    const version = state.availableVersion ?? '';
    const message =
        phase === 'available'
            ? t('updater.available', { version })
            : phase === 'downloading'
              ? t('updater.downloading', { percent: formatPercent(state.progress ?? 0, locale) })
              : phase === 'ready'
                ? t('updater.ready', { version })
                : t('updater.error', { error: state.error ?? t('common.unknown') });
    const Icon = phase === 'error' ? AlertTriangle : phase === 'ready' ? Sparkles : ArrowDownCircle;

    return (
        <div role="status" className="relative z-10 flex shrink-0 items-center gap-3 border-b border-line bg-surface-1/90 px-4 py-2 backdrop-blur-sm">
            <Icon className={phase === 'error' ? 'size-4 shrink-0 text-danger-ink' : 'size-4 shrink-0 text-primary-ink'} aria-hidden />
            <div className="min-w-0 flex-1">
                <p className="truncate text-sm text-fg">{message}</p>
                {phase === 'downloading' ? <ProgressBar value={state.progress} size="xs" className="mt-1 max-w-sm" label={message} /> : null}
            </div>
            <Link to="/about/changelog" className="text-xs font-medium text-fg-muted underline-offset-2 hover:text-fg hover:underline focus-visible:outline-2 focus-visible:outline-focus">
                {t('updater.whatsNew')}
            </Link>
            {phase === 'available' ? (
                <Button size="sm" variant="primary" onClick={() => install.mutate()} loading={install.isPending}>
                    {t('updater.download')}
                </Button>
            ) : null}
            {phase === 'ready' ? (
                <Button size="sm" variant="primary" icon={RefreshCw} onClick={() => install.mutate()} loading={install.isPending}>
                    {t('updater.install')}
                </Button>
            ) : null}
            {phase === 'error' ? (
                <Button size="sm" onClick={() => check.mutate()} loading={check.isPending}>
                    {t('common.retry')}
                </Button>
            ) : null}
            {phase !== 'downloading' ? <IconButton icon={X} size="sm" label={t('updater.later')} onClick={() => setHiddenFor(hideKey)} /> : null}
        </div>
    );
}
