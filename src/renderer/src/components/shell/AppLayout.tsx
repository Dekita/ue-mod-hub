/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/shell/AppLayout.tsx
* 
* Root app layout with the skip link, nav, footer and the routed page outlet; moves focus to the
* page when the section changes.
* 
*/
import { useEffect, useRef } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Backdrop } from '@/theme/ThemeController';
import { useGames, useSettings, useUiStore } from '@/data';
import { useI18n } from '@/i18n';
import { ErrorBoundary, RouteErrorFallback } from './ErrorBoundary';
import { Footer } from './Footer';
import { TopNav } from './TopNav';
import { MAIN_SCROLL_ID } from './main-scroll';
import { StartupUpdateCheck } from './StartupUpdateCheck';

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
        if (games.data.length === 0 && !dismissed && !settings.data.onboarded) void navigate('/welcome', { replace: true });
    }, [games.isSuccess, games.data, settings.isSuccess, settings.data, dismissed, navigate]);
}

/**
 * The original layout: top nav, the page scrolling over the dim game art, footer.
 * Each route renders inside its own error boundary.
 */
export function AppLayout() {
    const { t } = useI18n();
    const location = useLocation();
    const scrollRef = useRef<HTMLElement>(null);
    useFirstRunRedirect();

    useEffect(() => {
        scrollRef.current?.scrollTo({ top: 0 });
    }, [location.pathname]);

    // A new section (Play → Mods) puts focus on the page, so keyboard and screen reader users start
    // there. Tab changes inside a section (/settings/games → /settings/app) leave it on the tab.
    const section = location.pathname.split('/')[1] ?? '';
    const lastSection = useRef(section);
    useEffect(() => {
        if (lastSection.current === section) return;
        lastSection.current = section;
        scrollRef.current?.focus({ preventScroll: true });
    }, [section]);

    return (
        <div className="relative flex min-h-0 flex-1 flex-col">
            <a
                href={`#${MAIN_SCROLL_ID}`}
                onClick={(e) => {
                    // Focus the page instead of following the anchor (which would put #main-scroll in the address).
                    e.preventDefault();
                    scrollRef.current?.focus();
                }}
                className="umh-blk umh-blk-xs umh-blk-primary fixed top-[calc(var(--titlebar-h)+8px)] left-3 z-[90] -translate-y-[calc(100%+var(--titlebar-h)+16px)] focus:translate-y-0"
            >
                <span className="umh-blk-title">{t('nav.skipToContent')}</span>
            </a>
            <Backdrop />
            <TopNav />
            <main ref={scrollRef} id={MAIN_SCROLL_ID} className="relative min-h-0 flex-1 overflow-y-scroll [scrollbar-gutter:stable] focus:outline-none" tabIndex={-1}>
                <ErrorBoundary resetKeys={[location.pathname]} fallback={(props) => <RouteErrorFallback {...props} />}>
                    <Outlet />
                </ErrorBoundary>
            </main>
            <Footer />
            <StartupUpdateCheck />
        </div>
    );
}
