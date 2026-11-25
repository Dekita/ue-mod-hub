import { useState } from 'react';
import { Link } from 'react-router-dom';
import { BlockButton, CrossIcon, IconButton, ProgressBar } from '@/components/ui';
import { useCommandMutation, useUpdaterState } from '@/data';
import { formatPercent } from '@/lib/format';
import { useI18n } from '@/i18n';

/** Slim strip under the nav, in the bar colour, while an update is available/downloading/ready. */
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

    return (
        <div role="status" className="relative z-10 flex min-h-11 shrink-0 animate-fade-in items-center gap-4 border-b-3 border-edge bg-bar px-8 py-1.5 text-on-bar">
            <div className="flex min-w-0 flex-1 items-center gap-4">
                <p className="truncate font-bold">{message}</p>
                {phase === 'downloading' ? <ProgressBar value={state.progress} size="sm" className="max-w-xs" label={message} /> : null}
            </div>
            <Link to="/about/changelog" className="shrink-0 text-sm font-semibold underline-offset-2 opacity-85 hover:underline hover:opacity-100">
                {t('updater.whatsNew')}
            </Link>
            {phase === 'available' ? <BlockButton size="xs" variant="accent" title={t('updater.download')} onClick={() => install.mutate()} loading={install.isPending} /> : null}
            {phase === 'ready' ? <BlockButton size="xs" variant="accent" title={t('updater.install')} onClick={() => install.mutate()} loading={install.isPending} /> : null}
            {phase === 'error' ? <BlockButton size="xs" title={t('common.retry')} onClick={() => check.mutate()} loading={check.isPending} /> : null}
            {phase !== 'downloading' ? (
                <IconButton icon={CrossIcon} size="sm" label={t('updater.later')} onClick={() => setHiddenFor(hideKey)} className="-mr-2 text-on-bar/85 hover:bg-black/20 hover:text-on-bar" />
            ) : null}
        </div>
    );
}
