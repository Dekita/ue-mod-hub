import { QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { HashRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { ConfirmHost, Toaster, TooltipProvider } from '@/components/ui';
import { AppLayout } from '@/components/shell/AppLayout';
import { AppErrorFallback, ErrorBoundary, RouteErrorFallback } from '@/components/shell/ErrorBoundary';
import { NxmPrompt } from '@/components/shell/NxmPrompt';
import { TitleBar } from '@/components/shell/TitleBar';
import { EventBridge, createQueryClient, useSettings } from '@/data';
import { I18nProvider } from '@/i18n';
import { ThemeController } from '@/theme/ThemeController';
import { AboutPage } from '@/pages/about/AboutPage';
import { LogsPage } from '@/pages/logs/LogsPage';
import { NotFoundPage } from '@/pages/NotFoundPage';
import { OnboardingPage } from '@/pages/onboarding/OnboardingPage';
import { ModsPage } from '@/pages/mods/ModsPage';
import { PlayPage } from '@/pages/play/PlayPage';
import { ServersPage } from '@/pages/servers/ServersPage';
import { SettingsPage } from '@/pages/settings/SettingsPage';

function LocalizedApp() {
    const locale = useSettings().data?.locale;
    return (
        <I18nProvider locale={locale}>
            <ErrorBoundary fallback={({ error }) => <AppErrorFallback error={error} />}>
                <TooltipProvider>
                    <ThemeController />
                    <EventBridge />
                    <div className="flex h-full flex-col">
                        <TitleBar />
                        <HashRouter>
                            <AppRoutes />
                            <NxmPrompt />
                        </HashRouter>
                    </div>
                    <ConfirmHost />
                    <Toaster />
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
                <Route path="/servers/*" element={<ServersPage />} />
                <Route path="/logs/:source?" element={<LogsPage />} />
                <Route path="/settings/:tab?" element={<SettingsPage />} />
                <Route path="/about/:tab?" element={<AboutPage />} />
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
