/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/shell/UpdateNotice.tsx
*
* Compact app-update notice in the top nav, beside the settings cog: available, downloading, ready or failed.
*
*/
import { Link } from 'react-router-dom';
import { BlockButton, ProgressBar, Tooltip } from '@/components/ui';
import { useCommandMutation, useUpdaterState } from '@/data';
import { useI18n } from '@/i18n';
import { updaterStatusText } from './updater-text';
import { formatPercent } from '@/lib/format';

/**
 * Renders nothing unless an update is available, downloading, ready to install or failed. No dismiss:
 * a downloaded update installs when the app closes anyway, so the button only offers "now".
 */
export function UpdateNotice() {
    const { t, locale } = useI18n();
    const state = useUpdaterState().data;
    const install = useCommandMutation('updater.install');
    const check = useCommandMutation('updater.check');

    if (!state) return null;
    const { phase } = state;
    if (phase !== 'available' && phase !== 'downloading' && phase !== 'ready' && phase !== 'error') return null;

    const message = updaterStatusText(state, t, locale);

    return (
        <div className="flex min-w-0 animate-fade-in items-center gap-3" title={message}>
            {/* The live region is the status text only: percent ticks would otherwise be announced constantly. */}
            <span role="status" className="sr-only">
                {phase === 'downloading' ? t('updater.downloadingShort') : message}
            </span>
            {phase === 'downloading' ? (
                <div className="flex w-[150px] flex-col gap-1.5 text-sm font-semibold text-heading" aria-hidden>
                    <span className="flex justify-between gap-2">
                        <span className="truncate">{t('updater.downloadingShort')}</span>
                        <span className="tabular">{formatPercent(state.progress ?? 0, locale)}</span>
                    </span>
                    <ProgressBar value={state.progress} size="xs" label={message} />
                </div>
            ) : (
                <>
                    <Tooltip content={t('tips.update.whatsNew')} side="bottom">
                        <Link to="/about/changelog" className="shrink-0 text-sm font-semibold whitespace-nowrap text-muted underline-offset-2 hover:text-heading hover:underline">
                            {t('updater.whatsNew')}
                        </Link>
                    </Tooltip>
                    {phase === 'available' ? (
                        <BlockButton
                            size="sm"
                            variant="accent"
                            className="umh-blk-flat"
                            tooltipSide="bottom"
                            tooltip={t('tips.update.download', { version: state.availableVersion ?? '' })}
                            title={state.availableVersion ? t('updater.updateTo', { version: state.availableVersion }) : t('updater.download')}
                            onClick={() => install.mutate()}
                            loading={install.isPending}
                        />
                    ) : null}
                    {phase === 'ready' ? <BlockButton size="sm" variant="accent" className="umh-blk-flat" tooltipSide="bottom" tooltip={t('tips.update.install', { version: state.availableVersion ?? '' })} title={t('updater.install')} onClick={() => install.mutate()} loading={install.isPending} /> : null}
                    {phase === 'error' ? <BlockButton size="sm" variant="danger" className="umh-blk-flat" tooltipSide="bottom" tooltip={t('tips.update.retry')} title={t('updater.retryUpdate')} onClick={() => check.mutate()} loading={check.isPending} /> : null}
                </>
            )}
        </div>
    );
}
