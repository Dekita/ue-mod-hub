import type { ReactNode } from 'react';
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
            <div className="pointer-events-none truncate">
                <b className="font-bold">{t('app.name')}</b>
                {info ? <span className="ml-1.5 opacity-70 tabular">{t('app.version', { version: info.version })}</span> : null}
            </div>
            <div className="flex h-full items-stretch">
                <WindowButton label={t('titlebar.minimize')} onClick={() => windowAction('minimize')}>
                    <path d="M2 10h10" />
                </WindowButton>
                <WindowButton label={maximized ? t('titlebar.restore') : t('titlebar.maximize')} onClick={() => windowAction('toggleMaximize')}>
                    {maximized ? (
                        <>
                            <rect x="2" y="4.5" width="7.5" height="7.5" />
                            <path d="M4.5 4.5V2H12v7.5H9.5" />
                        </>
                    ) : (
                        <>
                            <rect x="2" y="2" width="10" height="10" />
                            <path d="M2 5h10" />
                        </>
                    )}
                </WindowButton>
                <WindowButton label={t('titlebar.close')} onClick={() => windowAction('close')} danger>
                    <path d="M3 3l8 8M11 3l-8 8" />
                </WindowButton>
            </div>
        </header>
    );
}

function WindowButton({ label, onClick, danger, children }: { label: string; onClick: () => void; danger?: boolean; children: ReactNode }) {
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
            <svg viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth={2} className="size-3.5" aria-hidden>
                {children}
            </svg>
        </button>
    );
}
