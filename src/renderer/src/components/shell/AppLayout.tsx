import { useEffect, useRef } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Backdrop } from '@/theme/ThemeController';
import { useGames, useSettings, useUiStore } from '@/data';
import { ActivityPanel } from './ActivityPanel';
import { ErrorBoundary, RouteErrorFallback } from './ErrorBoundary';
import { Sidebar } from './Sidebar';
import { UpdateBanner } from './UpdateBanner';

/** Sends first-time users (no managed games, setup never finished or skipped) to onboarding. */
function useFirstRunRedirect() {
    const games = useGames();
    const settings = useSettings();
    const navigate = useNavigate();
    const dismissed = useUiStore((s) => s.onboardingDismissed);
    const checked = useRef(false);
    useEffect(() => {
        if (checked.current || !games.isSuccess || !settings.isSuccess) return;
        checked.current = true;
        if (games.data.length === 0 && !dismissed && !settings.data.onboarded) navigate('/welcome', { replace: true });
    }, [games.isSuccess, games.data, settings.isSuccess, settings.data, dismissed, navigate]);
}

/** Sidebar + main content + activity panel. Each route renders inside its own error boundary. */
export function AppLayout() {
    const location = useLocation();
    const scrollRef = useRef<HTMLDivElement>(null);
    useFirstRunRedirect();

    useEffect(() => {
        scrollRef.current?.scrollTo({ top: 0 });
    }, [location.pathname]);

    return (
        <div className="relative flex min-h-0 flex-1">
            <Backdrop />
            <Sidebar />
            <main className="relative flex min-w-0 flex-1 flex-col">
                <UpdateBanner />
                <div ref={scrollRef} id="main-scroll" className="relative min-h-0 flex-1 overflow-y-auto" tabIndex={-1}>
                    <ErrorBoundary resetKeys={[location.pathname]} fallback={(props) => <RouteErrorFallback {...props} />}>
                        <Outlet />
                    </ErrorBoundary>
                </div>
            </main>
            <ActivityPanel />
        </div>
    );
}
