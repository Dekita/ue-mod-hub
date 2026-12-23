/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/shell/TitleBar.tsx
* 
* Custom window title bar with the app name and minimize, maximize and close buttons.
* 
*/
import { AppLogo, Tooltip, WindowIcon } from '@/components/ui';
import type { WindowGlyph } from '@/components/ui';
import { call } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useAppInfo, useUiStore } from '@/data';
import { useI18n } from '@/i18n';
import type { WindowAction } from '@shared/types';

function windowAction(action: WindowAction) {
    call('app.window', { action })
        .then(({ maximized }) => useUiStore.getState().setMaximized(maximized))
        .catch(() => undefined);
}

/** The theme-tinted strip at the very top: app name + version, then the window buttons. */
export function TitleBar() {
    const { t } = useI18n();
    const info = useAppInfo().data;
    const maximized = useUiStore((s) => s.maximized);
    return (
        <header
            className="drag-region relative z-40 flex h-[var(--titlebar-h)] shrink-0 items-center justify-between bg-bar pl-1.5 text-sm text-on-bar select-none"
            onDoubleClick={(e) => {
                if (e.target === e.currentTarget) windowAction('toggleMaximize');
            }}
        >
            <div className="pointer-events-none flex min-w-0 items-center gap-2 truncate">
                <AppLogo className="size-8 shrink-0" />
                <b className="umh-brand text-[0.8125rem]">{t('app.name')}</b>
                {info ? <span className="text-xs opacity-70 tabular">{t('app.version', { version: info.version })}</span> : null}
            </div>
            <div className="flex h-full items-stretch">
                <WindowButton label={t('titlebar.minimize')} onClick={() => windowAction('minimize')} glyph="minimize" />
                <WindowButton
                    label={maximized ? t('titlebar.restore') : t('titlebar.maximize')}
                    onClick={() => windowAction('toggleMaximize')}
                    glyph={maximized ? 'restore' : 'maximize'}
                />
                <WindowButton label={t('titlebar.close')} onClick={() => windowAction('close')} glyph="close" danger />
            </div>
        </header>
    );
}

function WindowButton({ label, onClick, danger, glyph }: { label: string; onClick: () => void; danger?: boolean; glyph: WindowGlyph }) {
    return (
        <Tooltip content={label} side="bottom" align={danger ? 'end' : 'center'}>
            <button
                type="button"
                aria-label={label}
                onClick={onClick}
                className={cn(
                    'no-drag flex w-12 items-center justify-center opacity-85 transition-[background-color,opacity] duration-150 hover:opacity-100 focus-visible:-outline-offset-3',
                    // Close takes the theme's danger colour, not Windows' fixed red.
                    danger ? 'hover:bg-danger hover:text-on-danger' : 'hover:bg-black/20',
                )}
            >
                <WindowIcon glyph={glyph} />
            </button>
        </Tooltip>
    );
}
