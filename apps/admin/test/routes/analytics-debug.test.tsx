/**
 * HOS-3953 / AC-F1-9.7 + AC-F1-9.8 — the diagnostics page shows the real
 * status and the reset button says what it does.
 *
 * The page used to query `/api/v1/health` and `/api/v1/health/db`, two routes
 * that do not exist, so it always showed `unknown`. The real status lives in
 * `GET /api/v1/admin/system/health` (status, db, redis in one payload).
 *
 * The only maintenance button on the page resets the accumulated usage
 * counters (`POST /api/v1/admin/metrics/reset`); its label and confirmation
 * say exactly that — the old "Limpiar caché" wording described an action the
 * endpoint does not perform.
 */

import { PermissionEnum } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider
} from '@tanstack/react-router';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Route as DebugRoute } from '@/routes/_authed/plataforma/metricas/diagnostico';

vi.unmock('@tanstack/react-router');
// The global setup stubs the guard to always render children; these tests
// need the real permission gate.
vi.unmock('@/components/auth/RoutePermissionGuard');

const fetchApi = vi.hoisted(() => vi.fn());
const authPermissions = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api/client', () => ({
    fetchApi
}));

vi.mock('@/hooks/use-auth-context', () => ({
    useAuthContext: () => ({
        user: { id: 'u1', permissions: authPermissions() },
        isAuthenticated: true,
        isLoading: false
    })
}));

const systemHealth = () => ({
    status: 'up',
    db: 'connected',
    redis: 'unknown',
    uptime: 12.4,
    timestamp: new Date().toISOString()
});

/** Mounts the real debug route with the given permission names. */
function mountAt(url: string, permissions: string[]) {
    authPermissions.mockReturnValue(permissions);
    const component = DebugRoute.options.component;
    if (!component) throw new Error('Missing debug route component');
    const root = createRootRoute();
    const authed = createRoute({ getParentRoute: () => root, id: '_authed' });
    const list = createRoute({
        getParentRoute: () => authed,
        path: '/plataforma/metricas/diagnostico',
        component
    });
    const history = createMemoryHistory({ initialEntries: [url] });
    const router = createRouter({
        routeTree: root.addChildren([authed.addChildren([list])]),
        history
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
        createElement(QueryClientProvider, { client }, createElement(RouterProvider, { router }))
    );
    return history;
}

const ALL_ACCESS = [
    PermissionEnum.DEBUG_TOOLS_ACCESS,
    PermissionEnum.SYSTEM_MAINTENANCE_MODE,
    PermissionEnum.METRICS_RESET
];

beforeEach(() => {
    fetchApi.mockReset();
    fetchApi.mockImplementation((input: { path: string; method?: string }) => {
        if (input.path === '/api/v1/admin/system/health') {
            return Promise.resolve({ data: { success: true, data: systemHealth() } });
        }
        return Promise.resolve({ data: { success: true, data: {} } });
    });
});

describe('analytics debug page (HOS-3953)', () => {
    it('queries the admin system health route and shows API and DB from it', async () => {
        mountAt('/plataforma/metricas/diagnostico', ALL_ACCESS);

        await waitFor(() =>
            expect(
                fetchApi.mock.calls.some(
                    (c) => (c[0] as { path: string }).path === '/api/v1/admin/system/health'
                )
            ).toBe(true)
        );

        // No call to the removed public health routes.
        expect(
            fetchApi.mock.calls.some(
                (c) =>
                    (c[0] as { path: string }).path === '/api/v1/health' ||
                    (c[0] as { path: string }).path === '/api/v1/health/db'
            )
        ).toBe(false);

        // The single payload drives both badges: API `up`, DB `connected`.
        await waitFor(() => expect(screen.getByText('up')).toBeInTheDocument());
        expect(screen.getByText('connected')).toBeInTheDocument();
    });

    it('the maintenance button says it resets metrics and confirms before POSTing', async () => {
        const user = userEvent.setup({ delay: null });
        mountAt('/plataforma/metricas/diagnostico', ALL_ACCESS);

        const button = await screen.findByRole('button', {
            name: 'admin-pages.analytics.debug.resetMetrics'
        });
        expect(button).toBeInTheDocument();

        // Nothing is posted until the confirmation is accepted.
        expect(
            fetchApi.mock.calls.some(
                (c) =>
                    (c[0] as { path: string }).path === '/api/v1/admin/metrics/reset' &&
                    (c[0] as { method?: string }).method === 'POST'
            )
        ).toBe(false);

        await user.click(button);
        expect(
            await screen.findByText('admin-pages.analytics.debug.resetMetricsConfirm')
        ).toBeInTheDocument();

        await user.click(
            screen.getByRole('button', {
                name: 'admin-pages.analytics.debug.resetMetricsConfirmAction'
            })
        );

        await waitFor(() =>
            expect(
                fetchApi.mock.calls.some(
                    (c) =>
                        (c[0] as { path: string }).path === '/api/v1/admin/metrics/reset' &&
                        (c[0] as { method?: string }).method === 'POST'
                )
            ).toBe(true)
        );
    });
});
