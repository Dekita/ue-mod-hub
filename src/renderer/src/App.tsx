/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/App.tsx
* 
* Defines the root React app with routing and lazily loaded rarely used pages.
* 
*/
import { QueryClientProvider } from '@tanstack/react-query';
import { Suspense, lazy, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { ConfirmHost, Toaster, TooltipProvider } from '@/components/ui';
import { AppLayout } from '@/components/shell/AppLayout';
import { AppErrorFallback, ErrorBoundary, RouteErrorFallback } from '@/components/shell/ErrorBoundary';
import { GlobalDrop } from '@/components/shell/GlobalDrop';
import { JobPrompts } from '@/components/shell/JobPrompts';
import { NxmPrompt } from '@/components/shell/NxmPrompt';
import { TitleBar } from '@/components/shell/TitleBar';
import { EventBridge, createQueryClient, useSettings } from '@/data';
import { I18nProvider } from '@/i18n';
import { ThemeController } from '@/theme/ThemeController';
import { NotFoundPage } from '@/pages/NotFoundPage';
import { OnboardingPage } from '@/pages/onboarding/OnboardingPage';
import { CollectionsPage } from '@/pages/collections/CollectionsPage';
import { ModsPage } from '@/pages/mods/ModsPage';
import { PlayPage } from '@/pages/play/PlayPage';
import { SettingsPage } from '@/pages/settings/SettingsPage';

// Rarely opened pages, split out of the main chunk (the About page pulls in the Markdown renderer).
const AboutPage = lazy(async () => ({ default: (await import('@/pages/about/AboutPage')).AboutPage }));
const LogsPage = lazy(async () => ({ default: (await import('@/pages/logs/LogsPage')).LogsPage }));

function LocalizedApp() {
    const locale = useSettings().data?.locale;
    return (
        <I18nProvider locale={locale}>
            <ErrorBoundary fallback={({ error }) => <AppErrorFallback error={error} />}>
                <TooltipProvider>
                    <ThemeController />
                    <EventBridge />
                    {/* The window frame: a border in the title bar's colour, like the original app. */}
                    <div className="flex h-full flex-col border-2 border-bar">
                        <TitleBar />
                        {/* Inside the router: links and navigation in dialogs and toasts need it. */}
                        <BrowserRouter>
                            <AppRoutes />
                            <GlobalDrop />
                            <NxmPrompt />
                            <JobPrompts />
                            <ConfirmHost />
                            <Toaster />
                        </BrowserRouter>
                    </div>
                </TooltipProvider>
            </ErrorBoundary>
        </I18nProvider>
    );
}

function AppRoutes() {
    const location = useLocation();
    return (
        <Routes>
            <Route
                path="/welcome"
                element={
                    <ErrorBoundary resetKeys={[location.pathname]} fallback={(props) => <RouteErrorFallback {...props} />}>
                        <OnboardingPage />
                    </ErrorBoundary>
                }
            />
            <Route element={<AppLayout />}>
                <Route index element={<Navigate to="/play" replace />} />
                <Route path="/play" element={<PlayPage />} />
                <Route path="/mods/*" element={<ModsPage />} />
                <Route path="/collections/*" element={<CollectionsPage />} />
                <Route
                    path="/logs/:source?"
                    element={
                        <Suspense fallback={null}>
                            <LogsPage />
                        </Suspense>
                    }
                />
                <Route path="/settings/:tab?" element={<SettingsPage />} />
                <Route
                    path="/about/:tab?"
                    element={
                        <Suspense fallback={null}>
                            <AboutPage />
                        </Suspense>
                    }
                />
                <Route path="*" element={<NotFoundPage />} />
            </Route>
        </Routes>
    );
}

export function App() {
    const [queryClient] = useState(createQueryClient);
    return (
        <ErrorBoundary fallback={({ error }) => <AppErrorFallback error={error} />}>
            <QueryClientProvider client={queryClient}>
                <LocalizedApp />
            </QueryClientProvider>
        </ErrorBoundary>
    );
}
