import {
    createFileRoute,
    type ErrorComponentProps,
    Link,
    Outlet,
    redirect,
    useRouter,
    useRouterState
} from '@tanstack/react-router';
import { SessionReadError, SessionReadHold } from '@/components/auth/SessionReadError';
import { AppLayout } from '@/components/layout/AppLayout';
import { AdminLocaleProvider } from '@/contexts/admin-locale-context';
import { AuthProvider } from '@/contexts/auth-context';
import { useTranslations } from '@/hooks/use-translations';
import type { AuthState } from '@/lib/auth-session';
import { decideAuthedGuard } from '@/lib/authed-guard';
import {
    isSessionUnreadableError,
    readPanelSession,
    SessionUnreadableError,
    sessionReadGate
} from '@/lib/session-read-gate';
import { adminLogger } from '@/utils/logger';

/**
 * NotFoundComponent for authenticated routes
 * Renders a 404 page within the authenticated layout
 */
function AuthedNotFoundComponent() {
    const { t } = useTranslations();

    return (
        <div className="flex min-h-[60vh] items-center justify-center">
            <div className="text-center">
                <div className="mb-4">
                    <h1 className="font-bold text-6xl text-muted-foreground/30">404</h1>
                </div>
                <h2 className="mb-2 font-semibold text-foreground text-xl">
                    {t('ui.errors.pageNotFound')}
                </h2>
                <p className="mb-6 text-muted-foreground">
                    {t('ui.errors.pageNotFoundDescription')}
                </p>
                <div className="space-x-4">
                    <Link
                        to="/"
                        className="inline-flex items-center rounded-md bg-primary px-4 py-2 font-medium text-primary-foreground text-sm transition-colors hover:bg-primary/90 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
                    >
                        {t('ui.actions.goBackHome')}
                    </Link>
                    <button
                        type="button"
                        onClick={() => {
                            if (typeof window !== 'undefined') {
                                window.history.back();
                            }
                        }}
                        className="inline-flex items-center rounded-md border bg-background px-4 py-2 font-medium text-foreground text-sm transition-colors hover:bg-accent focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
                    >
                        {t('ui.actions.goBack')}
                    </button>
                </div>
            </div>
        </div>
    );
}

/**
 * Replaces the whole panel when the session could not be read (HOS-4465). Any
 * other error keeps going up to the boundary that already handled it.
 */
function AuthedErrorComponent({ error }: ErrorComponentProps) {
    const router = useRouter();
    const isRetrying = useRouterState({ select: (s) => s.status === 'pending' });

    if (!isSessionUnreadableError(error)) {
        throw error;
    }

    return (
        <SessionReadError
            onRetry={() => void router.invalidate()}
            isRetrying={isRetrying}
        />
    );
}

/**
 * Protected Layout Route
 * All routes under this layout require authentication
 * Automatically applies AppLayout to all child routes
 */
export const Route = createFileRoute('/_authed')({
    beforeLoad: async ({ location, preload, abortController }) => {
        // HOS-2766: every redirect below stays inside the admin, so the guard
        // no longer resolves a locale for web URLs (it used to embed one in the
        // web signin and the web access-denied redirects).
        const authState = await readPanelSession({
            pathname: location.pathname,
            preload,
            signal: abortController.signal
        });

        const decision = decideAuthedGuard({
            authState,
            pathname: location.pathname
        });

        switch (decision.kind) {
            case 'session-unreadable':
                // HOS-4465: thrown, not returned, so no child route runs.
                throw new SessionUnreadableError();
            case 'redirect-signin':
                // HOS-2766 D-1: the admin's own login, carrying the requested
                // path so the signin returns there.
                throw redirect({ to: decision.to, search: decision.search });
            case 'redirect-forbidden':
                // HOS-2766 D-8: the admin's own access-denied page, which shows
                // the ADMIN session's email and signs out only that session.
                // Telemetry: log the original path the visitor was trying to
                // reach. We deliberately do NOT pass it to the page — it has no
                // consumer for it (HOS-609: single outcome for every
                // non-panel-access role).
                adminLogger.info('non-panel-access user redirected to admin forbidden page', {
                    userId: authState.userId,
                    originalPath: location.pathname
                });
                throw redirect({ to: '/auth/forbidden' });
            case 'redirect-change-password':
                throw redirect({ to: '/auth/change-password' });
            case 'allow':
                if (!preload) sessionReadGate.release();
                return decision.authState;
        }
    },
    component: AuthedLayout,
    errorComponent: AuthedErrorComponent,
    notFoundComponent: AuthedNotFoundComponent
});

/**
 * AuthedLayout Component
 * Wraps all authenticated routes with AppLayout
 */
function AuthedLayout() {
    const routeContext = Route.useRouteContext();
    // TYPE-WORKAROUND: TanStack Router context type can't infer dynamically-loaded auth fields populated in beforeLoad; cast restores the AuthState shape set there.
    const authState = routeContext as unknown as AuthState;

    return (
        <AuthProvider initialAuthState={authState}>
            <SessionReadHold>
                <AdminLocaleProvider
                    userId={authState.userId ?? undefined}
                    initialLanguage={authState.languageAdmin}
                >
                    <AppLayout>
                        <Outlet />
                    </AppLayout>
                </AdminLocaleProvider>
            </SessionReadHold>
        </AuthProvider>
    );
}
