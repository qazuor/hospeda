/**
 * Tests for ViewsWidget component (SPEC-197 T-015).
 *
 * `useDashboardResolver`, `useTranslations` and `fetchApi` are mocked; each
 * render is wrapped in `QueryClientProvider` so `useQuery` works.
 *
 * Covers: unavailable source, one row per trackable type, window toggle
 * re-fetch and error body.
 */

import { TRACKABLE_ENTITY_TYPES } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Widget } from '@/config/ia/schema';
import { ViewsWidget } from '../ViewsWidget';

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const mockResolveForScope = vi.fn();

vi.mock('@/contexts/dashboard-resolver-context', () => ({
    useDashboardResolver: () => ({
        resolveForScope: mockResolveForScope
    })
}));

vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({
        t: (key: string) => {
            const MAP: Record<string, string> = {
                'common.window.ariaLabel': 'Período de tiempo',
                'common.window.7d': '7d',
                'common.window.30d': '30d',
                'admin-pages.analytics.views.labelAccommodation': 'Alojamientos',
                'admin-pages.analytics.views.labelPost': 'Publicaciones',
                'admin-pages.analytics.views.labelEvent': 'Eventos',
                'admin-pages.analytics.views.labelUnique': 'Únicos',
                'admin-pages.analytics.views.labelTotal': 'Totales'
            };
            return MAP[key] ?? key;
        }
    })
}));

// Mock fetchApi — the ViewsWidget calls it directly for window-parameterized fetches.
const mockFetchApi = vi.fn();
vi.mock('@/lib/api/client', () => ({
    fetchApi: (...args: unknown[]) => mockFetchApi(...args)
}));

vi.mock('@repo/icons', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/icons')>()),
    AlertTriangleIcon: () => <svg data-testid="alert-icon" />
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Wraps a fetch body in the fetchApi `{ data, status }` envelope. */
function envelope(body: unknown) {
    return { data: body, status: 200 };
}

/** Creates a fresh QueryClient with retries disabled for deterministic tests. */
function makeClient() {
    return new QueryClient({
        defaultOptions: { queries: { retry: false } }
    });
}

function Wrapper({ children, client }: { children: ReactNode; client: QueryClient }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

/** Minimal Widget fixture. */
const adminWidget: Widget = {
    id: 'admin-card-views',
    type: 'views',
    label: { es: 'Vistas de plataforma', en: 'Platform views', pt: 'Visualizações' },
    scope: 'all',
    onMissing: 'hide',
    config: {
        source: 'admin.views.summary',
        accent: 'sky'
    }
};

/** Resolver options used when the source IS registered. */
const foundOptions = {
    queryKey: ['dashboard', 'admin.views.summary', 'ADMIN', 'all'],
    queryFn: async () => null,
    staleTime: 60_000
};

beforeEach(() => {
    // resetAllMocks clears both call history AND pending mockResolvedValueOnce
    // queues — preventing leakage between tests.
    vi.resetAllMocks();
    // Default: source is registered (can be overridden per test).
    mockResolveForScope.mockReturnValue({ found: true, options: foundOptions });
});

// ---------------------------------------------------------------------------
// Unavailable state
// ---------------------------------------------------------------------------

describe('ViewsWidget — unavailable state', () => {
    it('renders unavailable body when source is not registered', () => {
        mockResolveForScope.mockReturnValue({ found: false, options: foundOptions });
        const client = makeClient();

        render(
            <Wrapper client={client}>
                <ViewsWidget widget={adminWidget} />
            </Wrapper>
        );

        expect(screen.getByTestId('list-widget-unavailable')).toBeInTheDocument();
    });
});

// ---------------------------------------------------------------------------
// Summary rows, window toggle and error
// ---------------------------------------------------------------------------

describe('ViewsWidget — ADMIN summary variant', () => {
    it('renders one row per trackable type (zero-filled beyond the three returned)', async () => {
        mockFetchApi.mockResolvedValueOnce(
            envelope({
                success: true,
                data: [
                    { entityType: 'ACCOMMODATION', unique: 100, total: 400 },
                    { entityType: 'POST', unique: 50, total: 200 },
                    { entityType: 'EVENT', unique: 25, total: 80 }
                ]
            })
        );

        const client = makeClient();
        render(
            <Wrapper client={client}>
                <ViewsWidget widget={adminWidget} />
            </Wrapper>
        );

        await waitFor(() => {
            expect(screen.getByTestId('views-admin-summary')).toBeInTheDocument();
        });

        const rows = screen.getAllByTestId('views-admin-row');
        expect(rows).toHaveLength(TRACKABLE_ENTITY_TYPES.length);

        expect(screen.getByText('Alojamientos')).toBeInTheDocument();
        expect(screen.getByText('Publicaciones')).toBeInTheDocument();
        expect(screen.getByText('Eventos')).toBeInTheDocument();

        // Unique and total values
        expect(screen.getByText('100 únicos')).toBeInTheDocument();
        expect(screen.getByText('400 totales')).toBeInTheDocument();
    });

    it('renders WindowToggle on admin summary card', async () => {
        mockFetchApi.mockResolvedValueOnce(
            envelope({
                success: true,
                data: [
                    { entityType: 'ACCOMMODATION', unique: 1, total: 2 },
                    { entityType: 'POST', unique: 1, total: 2 },
                    { entityType: 'EVENT', unique: 1, total: 2 }
                ]
            })
        );

        const client = makeClient();
        render(
            <Wrapper client={client}>
                <ViewsWidget widget={adminWidget} />
            </Wrapper>
        );

        expect(screen.getByText('30d')).toBeInTheDocument();
        expect(screen.getByText('7d')).toBeInTheDocument();
    });

    it('re-fetches the admin endpoint with ?window=7d when the toggle changes', async () => {
        mockFetchApi.mockResolvedValue(envelope({ success: true, data: [] }));
        const user = userEvent.setup({ delay: null });
        render(
            <Wrapper client={makeClient()}>
                <ViewsWidget widget={adminWidget} />
            </Wrapper>
        );
        await screen.findByTestId('views-admin-summary');

        await user.click(screen.getByText('7d'));

        await waitFor(() => {
            expect(mockFetchApi.mock.calls.map(([call]) => call.path)).toEqual([
                '/api/v1/admin/views/summary?window=30d',
                '/api/v1/admin/views/summary?window=7d'
            ]);
        });
    });

    it('renders the error body when the fetch fails', async () => {
        mockFetchApi.mockRejectedValueOnce(new Error('Server error'));
        render(
            <Wrapper client={makeClient()}>
                <ViewsWidget widget={adminWidget} />
            </Wrapper>
        );
        expect(await screen.findByTestId('list-widget-error')).toBeInTheDocument();
    });
});
