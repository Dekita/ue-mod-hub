/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/shell/ErrorBoundary.tsx
* 
* Error boundary and route error fallback that show a recoverable error screen instead of a crash.
* 
*/
import { Component, useState } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { BlockButton, Button } from '@/components/ui';
import { errorMessage } from '@/lib/api';
import { useI18n } from '@/i18n';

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
    const { t } = useI18n();
    const [open, setOpen] = useState(false);
    const stack = error instanceof Error ? error.stack : undefined;
    return (
        <div className="w-full max-w-xl">
            <Button variant="link" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
                {t('errors.showDetails')}
            </Button>
            {open ? (
                <pre className="umh-inset selectable mt-2 max-h-56 overflow-auto p-3 text-left font-mono text-xs whitespace-pre-wrap text-muted">
                    {errorMessage(error)}
                    {stack ? `\n\n${stack}` : ''}
                </pre>
            ) : null}
        </div>
    );
}

/** Fallback for one screen: the shell keeps working. */
export function RouteErrorFallback({ error, reset }: { error: unknown; reset: () => void }) {
    const { t } = useI18n();
    const navigate = useNavigate();
    return (
        <div role="alert" className="flex h-full flex-col items-center justify-center gap-5 px-6 py-16 text-center">
            <div className="max-w-md">
                <h2 className="umh-h2">{t('errors.boundaryTitle')}</h2>
                <p className="mt-1.5 text-muted">{t('errors.boundaryBody')}</p>
            </div>
            <div className="grid grid-cols-2 gap-4">
                <BlockButton variant="accent" size="sm" title={t('common.retry')} onClick={reset} />
                <BlockButton
                    size="sm"
                    title={t('errors.goHome')}
                    onClick={() => {
                        void navigate('/play');
                        reset();
                    }}
                />
            </div>
            <Details error={error} />
        </div>
    );
}

/** Last-resort fallback for the whole app (no router or data needed). */
export function AppErrorFallback({ error }: { error: unknown }) {
    const { t } = useI18n();
    return (
        <div role="alert" className="flex h-full flex-col items-center justify-center gap-5 bg-body px-6 text-center text-text">
            <div className="max-w-md">
                <h1 className="umh-h1 umh-h1-page">{t('errors.appTitle')}</h1>
                <p className="mt-1.5 text-muted">{t('errors.appBody')}</p>
            </div>
            <BlockButton variant="accent" size="sm" title={t('errors.reload')} onClick={() => window.location.reload()} />
            <Details error={error} />
        </div>
    );
}
