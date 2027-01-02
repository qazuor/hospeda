/**
 * Smoke tests for the 3 analytics routes.
 *
 * Verifies that each page renders without crashing.
 * These are NOT functional tests -- they only check that the component
 * tree mounts successfully with mocked dependencies.
 */

import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../helpers/render-with-providers';

// Override the global @tanstack/react-router mock to include createFileRoute
vi.mock('@tanstack/react-router', () => ({
    useRouter: () => ({
        navigate: vi.fn(),
        history: { push: vi.fn(), replace: vi.fn() }
    }),
    useNavigate: () => vi.fn(),
    useSearch: () => ({ page: 1, pageSize: 20 }),
    useParams: () => ({}),
    useLocation: () => ({ pathname: '/pendientes', search: '', hash: '' }),
    useRouterState: () => ({ location: { pathname: '/pendientes', search: '', hash: '' } }),
    Link: ({ children, to, ...props }: Record<string, unknown>) => (
        <a
            href={to as string}
            {...props}
        >
            {children as React.ReactNode}
        </a>
    ),
    Outlet: () => null,
    createRouter: vi.fn(),
    createRoute: vi.fn(),
    createRootRoute: vi.fn(),
    createFileRoute:
        (_path: string) =>
        (routeOptions: { component: React.ComponentType; [key: string]: unknown }) => ({
            options: routeOptions,
            useSearch: vi.fn(() => ({ page: 1, pageSize: 20 })),
            useParams: vi.fn(() => ({})),
            useNavigate: () => vi.fn(),
            useLoaderData: vi.fn(() => null)
        })
}));

import { Route as AnalyticsBusinessRoute } from '@/routes/_authed/clientes/resumen';
// Import route modules AFTER mocks are set up
import { Route as AnalyticsDebugRoute } from '@/routes/_authed/plataforma/metricas/diagnostico';
import { Route as AnalyticsUsageRoute } from '@/routes/_authed/plataforma/metricas/uso';

describe('Analytics smoke tests', () => {
    it('renders analytics usage page without crashing', async () => {
        const Page = AnalyticsUsageRoute.options.component;
        if (!Page) throw new Error('Component not found in Route.options');

        const { findByText } = renderWithProviders(<Page />);

        expect(await findByText('admin-pages.analytics.usage.title')).toBeInTheDocument();
    });

    it('renders analytics business page without crashing', async () => {
        const Page = AnalyticsBusinessRoute.options.component;
        if (!Page) throw new Error('Component not found in Route.options');

        const { findByText } = renderWithProviders(<Page />);

        expect(await findByText('Resumen del negocio')).toBeInTheDocument();
    });

    it('renders analytics debug page without crashing', async () => {
        const Page = AnalyticsDebugRoute.options.component;
        if (!Page) throw new Error('Component not found in Route.options');

        const { findByText } = renderWithProviders(<Page />);

        expect(await findByText('admin-pages.analytics.debug.title')).toBeInTheDocument();
    });
});
