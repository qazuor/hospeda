/**
 * HOS-3953 / AC-F1-9.19 + AC-F1-9.8 — the diagnostics page gates three
 * independent permissions.
 *
 *   - ENTER: `DEBUG_TOOLS_ACCESS` — the direct address is wrapped in
 *     `RoutePermissionGuard`; without it the visitor is redirected and the
 *     content component never mounts, so not a single query leaves the page.
 *   - VIEW: `SYSTEM_MAINTENANCE_MODE` — without it the health endpoint (which
 *     requires it server-side) is never queried and the page says permission
 *     is missing.
 *   - RESET: `METRICS_RESET` — without it there is no reset button at all.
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

const hasBeenCalledWith = (path: string, method?: string) =>
    fetchApi.mock.calls.some(
        (c) =>
            (c[0] as { path: string }).path === path &&
            (method === undefined || (c[0] as { method?: string }).method === method)
    );

beforeEach(() => {
    fetchApi.mockReset();
    fetchApi.mockImplementation(() =>
        Promise.resolve({ data: { success: true, data: systemHealth() } })
    );
});

describe('analytics debug permissions (HOS-3953)', () => {
    it('without DEBUG_TOOLS_ACCESS the visitor is redirected and nothing is queried', async () => {
        const history = mountAt('/plataforma/metricas/diagnostico', [
            PermissionEnum.SYSTEM_MAINTENANCE_MODE
        ]);

        await waitFor(() => expect(history.location.pathname).toBe('/pendientes'));

        expect(screen.queryByText('admin-pages.analytics.debug.title')).not.toBeInTheDocument();
        expect(fetchApi).not.toHaveBeenCalled();
    });

    it('with access and status but without METRICS_RESET the page renders with no reset button', async () => {
        mountAt('/plataforma/metricas/diagnostico', [
            PermissionEnum.DEBUG_TOOLS_ACCESS,
            PermissionEnum.SYSTEM_MAINTENANCE_MODE
        ]);

        await waitFor(() => expect(hasBeenCalledWith('/api/v1/admin/system/health')).toBe(true));
        await waitFor(() => expect(screen.getByText('up')).toBeInTheDocument());

        expect(
            screen.queryByRole('button', { name: 'admin-pages.analytics.debug.resetMetrics' })
        ).not.toBeInTheDocument();
    });

    it('without SYSTEM_MAINTENANCE_MODE the status is not queried and the page says why', async () => {
        mountAt('/plataforma/metricas/diagnostico', [PermissionEnum.DEBUG_TOOLS_ACCESS]);

        await screen.findByText('admin-pages.analytics.debug.noStatusPermission');

        expect(hasBeenCalledWith('/api/v1/admin/system/health')).toBe(false);
        expect(screen.queryByText('up')).not.toBeInTheDocument();
    });

    it('cancelling the confirmation does not call the API; accepting POSTs once', async () => {
        const user = userEvent.setup({ delay: null });
        mountAt('/plataforma/metricas/diagnostico', [
            PermissionEnum.DEBUG_TOOLS_ACCESS,
            PermissionEnum.SYSTEM_MAINTENANCE_MODE,
            PermissionEnum.METRICS_RESET
        ]);

        await waitFor(() => expect(screen.getByText('up')).toBeInTheDocument());

        await user.click(
            screen.getByRole('button', { name: 'admin-pages.analytics.debug.resetMetrics' })
        );
        await screen.findByText('admin-pages.analytics.debug.resetMetricsConfirm');

        // Cancel path: the description text stays but the counters are untouched.
        await user.click(
            screen.getByRole('button', { name: 'admin-pages.analytics.debug.cancel' })
        );
        expect(hasBeenCalledWith('/api/v1/admin/metrics/reset', 'POST')).toBe(false);

        // Confirm path: exactly one POST to the metrics reset endpoint.
        await user.click(
            screen.getByRole('button', { name: 'admin-pages.analytics.debug.resetMetrics' })
        );
        await user.click(
            screen.getByRole('button', {
                name: 'admin-pages.analytics.debug.resetMetricsConfirmAction'
            })
        );
        await waitFor(() =>
            expect(hasBeenCalledWith('/api/v1/admin/metrics/reset', 'POST')).toBe(true)
        );

        const resetCalls = fetchApi.mock.calls.filter(
            (c) => (c[0] as { path: string }).path === '/api/v1/admin/metrics/reset'
        );
        expect(resetCalls).toHaveLength(1);
    });
});
