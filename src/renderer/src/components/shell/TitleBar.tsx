import { Copy, Minus, Square, X } from 'lucide-react';
import type { ComponentType } from 'react';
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

/** Frameless window title bar: drag region with window controls (Windows layout). */
export function TitleBar() {
    const t = useT();
    const info = useAppInfo().data;
    const maximized = useUiStore((s) => s.maximized);
    return (
        <header
            className="drag-region relative z-40 flex h-[var(--titlebar-h)] shrink-0 items-center border-b border-line/70 bg-surface-0 select-none"
            onDoubleClick={(e) => {
                if (e.target === e.currentTarget) windowAction('toggleMaximize');
            }}
        >
            <div className="pointer-events-none flex items-center gap-2 pl-3">
                <img src="logo.webp" alt="" className="size-[18px]" draggable={false} />
                <span className="text-xs font-semibold tracking-wide text-fg">{t('app.name')}</span>
                {info ? <span className="text-2xs text-fg-subtle tabular">{t('app.version', { version: info.version })}</span> : null}
            </div>
            <div className="ml-auto flex h-full items-stretch">
                <WindowButton label={t('titlebar.minimize')} icon={Minus} onClick={() => windowAction('minimize')} />
                <WindowButton
                    label={maximized ? t('titlebar.restore') : t('titlebar.maximize')}
                    icon={maximized ? Copy : Square}
                    iconClassName={maximized ? 'size-3 -scale-x-100' : 'size-3'}
                    onClick={() => windowAction('toggleMaximize')}
                />
                <WindowButton label={t('titlebar.close')} icon={X} danger onClick={() => windowAction('close')} />
            </div>
        </header>
    );
}

function WindowButton({
    label,
    icon: Icon,
    onClick,
    danger,
    iconClassName,
}: {
    label: string;
    icon: ComponentType<{ className?: string }>;
    onClick: () => void;
    danger?: boolean;
    iconClassName?: string;
}) {
    return (
        <button
            type="button"
            aria-label={label}
            title={label}
            onClick={onClick}
            className={cn(
                'no-drag flex w-[46px] items-center justify-center text-fg-muted transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus',
                danger ? 'hover:bg-[#c42b1c] hover:text-white' : 'hover:bg-surface-3 hover:text-fg',
            )}
        >
            <Icon className={iconClassName ?? 'size-4'} aria-hidden />
        </button>
    );
}
