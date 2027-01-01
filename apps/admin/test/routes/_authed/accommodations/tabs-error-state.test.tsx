/**
 * HOS-3938 / AC-F1-8.9: every accommodation tab says that its data did not load,
 * offers «Reintentar» and keeps the tabs. Runs the real routes, layout and
 * queries; only the HTTP client is replaced.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ComponentType } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/errors';

const { fetchApi } = vi.hoisted(() => ({ fetchApi: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ fetchApi }));
vi.mock('@tanstack/react-router', () => ({
    createFileRoute: () => (options: Record<string, unknown>) => ({
        ...options,
        useParams: () => ({ id: 'a1' })
    }),
    useLocation: () => ({ pathname: '/catalogo/alojamientos/a1' }),
    useNavigate: () => vi.fn(),
    Link: ({ children }: { readonly children: React.ReactNode }) => <a href="/">{children}</a>
}));
vi.mock('@/components/layout/PageTabs', () => ({
    accommodationTabs: [],
    PageTabs: () => <nav aria-label="tabs" />
}));
vi.mock('@/components/layout/Breadcrumbs', () => ({ Breadcrumbs: () => null }));
vi.mock('@/components/auth/PermissionGate', () => ({
    PermissionGate: ({ children }: { readonly children: React.ReactNode }) => children
}));

const RETRY = { name: 'admin-common.listStates.retry' };
const LOAD_ERROR = 'admin-common.detailStates.loadErrorTitle';
const NOT_FOUND = 'admin-common.detailStates.notFound';

const ACCOMMODATION = {
    id: 'a1',
    ownerId: 'o1',
    name: 'Casa del Río',
    amenities: [],
    reviewsCount: 0,
    price: null
};
/** What each path answers; a missing one is a dead connection. */
let answers: Record<string, unknown> = {};
const DETAIL = '/api/v1/admin/accommodations/a1';

beforeEach(() => {
    answers = {};
    fetchApi.mockReset().mockImplementation(async ({ path }: { readonly path: string }) => {
        const answer = answers[path];
        if (answer instanceof Error) throw answer;
        if (!answer) throw new TypeError('Failed to fetch');
        return { data: { success: true, data: answer }, status: 200 };
    });
});

type RouteModule = { readonly Route: unknown };

async function renderTab(load: () => Promise<RouteModule>) {
    const { Route } = await load();
    const Page = (Route as { readonly component: ComponentType }).component;
    render(
        <QueryClientProvider
            client={
                new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } })
            }
        >
            <Page />
        </QueryClientProvider>
    );
}

const tabs = {
    pricing: () => import('@/routes/_authed/catalogo/alojamientos/$id_.pricing'),
    amenities: () => import('@/routes/_authed/catalogo/alojamientos/$id_.amenities'),
    reviews: () => import('@/routes/_authed/catalogo/alojamientos/$id_.reviews'),
    gallery: () => import('@/routes/_authed/catalogo/alojamientos/$id_.gallery'),
    faqs: () => import('@/routes/_authed/catalogo/alojamientos/$id_.faqs'),
    occupancy: () => import('@/routes/_authed/catalogo/alojamientos/$id_.occupancy')
};

describe('accommodation that did not load', () => {
    it.each([
        ['pricing', tabs.pricing, 'admin-tabs.pricing'],
        ['amenities', tabs.amenities, 'admin-tabs.amenities'],
        ['reviews', tabs.reviews, 'admin-tabs.reviews'],
        ['gallery', tabs.gallery, 'admin-pages.gallery.errors.loadFailed'],
        ['faqs', tabs.faqs, 'admin-pages.faqs.title'],
        ['occupancy', tabs.occupancy, 'admin-pages.accommodations.occupancy.title']
    ])('%s: shows the error, keeps the tabs, and Reintentar loads it', async (_n, load, content) => {
        await renderTab(load);

        expect(await screen.findByText(LOAD_ERROR)).toBeInTheDocument();
        expect(screen.getByRole('navigation', { name: 'tabs' })).toBeInTheDocument();
        expect(screen.queryByText(content)).not.toBeInTheDocument();
        expect(screen.getAllByRole('button')).toHaveLength(1);

        answers[DETAIL] = ACCOMMODATION;
        fireEvent.click(screen.getByRole('button', RETRY));

        expect(await screen.findByText(content)).toBeInTheDocument();
        expect(screen.queryByText(LOAD_ERROR)).not.toBeInTheDocument();
    });

    it('a 404 says it was not found and offers no retry', async () => {
        answers[DETAIL] = new ApiError('not found', { status: 404 });
        await renderTab(tabs.amenities);

        expect(await screen.findByText(NOT_FOUND)).toBeInTheDocument();
        expect(screen.queryByRole('button')).not.toBeInTheDocument();
    });
});

describe('own data of the tab that did not load', () => {
    beforeEach(() => {
        answers[DETAIL] = ACCOMMODATION;
    });

    it.each([
        [
            'gallery',
            tabs.gallery,
            'admin-pages.gallery.errors.loadFailed',
            `${DETAIL}/media?state=visible`,
            { media: [] },
            'admin-pages.gallery.grid.empty'
        ],
        [
            'faqs',
            tabs.faqs,
            'admin-pages.faqs.errors.loadFailed',
            `${DETAIL}/faqs`,
            { faqs: [] },
            'admin-pages.faqs.empty'
        ],
        [
            'occupancy',
            tabs.occupancy,
            'No se pudo cargar el calendario de ocupación.',
            `${DETAIL}/occupancy`,
            { occupancy: [] },
            'Este alojamiento no tiene fechas ocupadas registradas.'
        ]
    ])('%s: shows the error and Reintentar loads it', async (_n, load, title, path, data, empty) => {
        await renderTab(load);

        expect(await screen.findByText(title)).toBeInTheDocument();
        expect(screen.queryByText(empty)).not.toBeInTheDocument();
        expect(document.querySelector('input[type="file"]')).toBeNull();

        answers[path] = data;
        fireEvent.click(screen.getByRole('button', RETRY));

        expect(await screen.findByText(empty)).toBeInTheDocument();
        expect(screen.queryByText(title)).not.toBeInTheDocument();
    });

    it('faqs: «Agregar» is off until the list loads', async () => {
        await renderTab(tabs.faqs);
        await screen.findByText('admin-pages.faqs.errors.loadFailed');
        const add = () => screen.getByRole('button', { name: /admin-pages\.faqs\.actions\.add/ });
        expect(add()).toBeDisabled();

        answers[`${DETAIL}/faqs`] = { faqs: [] };
        fireEvent.click(screen.getByRole('button', RETRY));

        await waitFor(() => expect(add()).toBeEnabled());
    });
});
