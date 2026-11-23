import { WindowIcon } from '@/components/ui';
import type { WindowGlyph } from '@/components/ui';
import { call } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useAppInfo, useUiStore } from '@/data';
import { useT } from '@/i18n';
import type { WindowAction } from '@shared/types';

function windowAction(action: WindowAction) {
    call('app.window', { action })
        .then(({ maximized }) => useUiStore.getState().setMaximized(maximized))
        .catch(() => undefined);
}

/** The theme-tinted strip at the very top: app name + version, then the window buttons. */
export function TitleBar() {
    const t = useT();
    const info = useAppInfo().data;
    const maximized = useUiStore((s) => s.maximized);
    return (
        <header
            className="drag-region relative z-40 flex h-[var(--titlebar-h)] shrink-0 items-center justify-between bg-bar pl-4 text-sm text-on-bar select-none"
            onDoubleClick={(e) => {
                if (e.target === e.currentTarget) windowAction('toggleMaximize');
            }}
        >
            <div className="pointer-events-none flex min-w-0 items-baseline gap-2 truncate">
                <b className="umh-brand text-[0.6875rem] tracking-[0.02em] uppercase">{t('app.name')}</b>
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
        <button
            type="button"
            aria-label={label}
            title={label}
            onClick={onClick}
            className={cn(
                'no-drag flex w-12 items-center justify-center opacity-85 transition-[background-color,opacity] duration-150 hover:opacity-100 focus-visible:-outline-offset-3',
                danger ? 'hover:bg-[#c42b1c] hover:text-white' : 'hover:bg-black/20',
            )}
        >
            <WindowIcon glyph={glyph} />
        </button>
    );
}
