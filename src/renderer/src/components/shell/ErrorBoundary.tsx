import { Component, useState } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { AlertOctagon, Home, RotateCw } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui';
import { errorMessage } from '@/lib/api';
import { useT } from '@/i18n';

interface BoundaryProps {
    children: ReactNode;
    fallback: (props: { error: unknown; reset: () => void }) => ReactNode;
    /** Changing any of these resets the boundary (e.g. the route path). */
    resetKeys?: readonly unknown[];
}

interface BoundaryState {
    error: unknown;
    keys: readonly unknown[] | undefined;
}

export class ErrorBoundary extends Component<BoundaryProps, BoundaryState> {
    override state: BoundaryState = { error: null, keys: this.props.resetKeys };

    static getDerivedStateFromError(error: unknown): Partial<BoundaryState> {
        return { error: error ?? new Error('Unknown error') };
    }

    static getDerivedStateFromProps(props: BoundaryProps, state: BoundaryState): Partial<BoundaryState> | null {
        const changed =
            props.resetKeys?.length !== state.keys?.length || props.resetKeys?.some((key, i) => !Object.is(key, state.keys?.[i]));
        return changed ? { error: null, keys: props.resetKeys } : null;
    }

    override componentDidCatch(error: unknown, info: ErrorInfo) {
        console.error('[ui] render error', error, info.componentStack);
    }

    reset = () => this.setState({ error: null });

    override render() {
        if (this.state.error) return this.props.fallback({ error: this.state.error, reset: this.reset });
        return this.props.children;
    }
}

function Details({ error }: { error: unknown }) {
    const t = useT();
    const [open, setOpen] = useState(false);
    const stack = error instanceof Error ? error.stack : undefined;
    return (
        <div className="w-full max-w-xl">
            <button type="button" className="text-xs text-fg-subtle underline-offset-2 hover:underline" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
                {t('errors.showDetails')}
            </button>
            {open ? (
                <pre className="selectable mt-2 max-h-56 overflow-auto rounded-lg border border-line bg-surface-0 p-3 text-left font-mono text-2xs whitespace-pre-wrap text-fg-muted">
                    {errorMessage(error)}
                    {stack ? `\n\n${stack}` : ''}
                </pre>
            ) : null}
        </div>
    );
}

/** Fallback for one screen: the shell keeps working. */
export function RouteErrorFallback({ error, reset }: { error: unknown; reset: () => void }) {
    const t = useT();
    const navigate = useNavigate();
    return (
        <div role="alert" className="flex h-full flex-col items-center justify-center gap-4 px-6 py-16 text-center">
            <div className="flex size-12 items-center justify-center rounded-2xl border border-danger/40 bg-danger/15 text-danger-ink">
                <AlertOctagon className="size-6" aria-hidden />
            </div>
            <div className="max-w-md">
                <h2 className="text-xl font-semibold">{t('errors.boundaryTitle')}</h2>
                <p className="mt-1 text-sm text-fg-muted">{t('errors.boundaryBody')}</p>
            </div>
            <div className="flex gap-2">
                <Button variant="primary" icon={RotateCw} onClick={reset}>
                    {t('common.retry')}
                </Button>
                <Button
                    icon={Home}
                    onClick={() => {
                        navigate('/play');
                        reset();
                    }}
                >
                    {t('errors.goHome')}
                </Button>
            </div>
            <Details error={error} />
        </div>
    );
}

/** Last-resort fallback for the whole app (no router or data needed). */
export function AppErrorFallback({ error }: { error: unknown }) {
    const t = useT();
    return (
        <div role="alert" className="flex h-full flex-col items-center justify-center gap-4 bg-surface-0 px-6 text-center text-fg">
            <AlertOctagon className="size-10 text-danger-ink" aria-hidden />
            <div className="max-w-md">
                <h1 className="text-2xl font-semibold">{t('errors.appTitle')}</h1>
                <p className="mt-1 text-sm text-fg-muted">{t('errors.appBody')}</p>
            </div>
            <Button variant="primary" icon={RotateCw} onClick={() => window.location.reload()}>
                {t('errors.reload')}
            </Button>
            <Details error={error} />
        </div>
    );
}
