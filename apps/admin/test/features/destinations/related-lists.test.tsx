/**
 * F6.1c (HOS-4181, AC-F6-1.4): the three always-empty destination sub-tabs are
 * gone; the destination record links the filtered lists instead.
 *
 * The old sub-tabs read relations the detail query never loads, so they always
 * rendered empty. Now the record links open the real lists with the destination
 * preselected: with data of two destinations, each link asks only for the chosen
 * one, the destinationId filter shows as a chip and can be removed, and the
 * attractions link opens the whole catalog (the API has no destination filter
 * for attractions — the relation lives in another table).
 */

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    type RouteComponent,
    RouterProvider
} from '@tanstack/react-router';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/ui/ToastProvider';
import { mockAccommodation } from '../../fixtures/accommodation.fixture';
import { mockEvent } from '../../fixtures/event.fixture';
import { createTestQueryClient } from '../../helpers/create-test-query-client';

vi.unmock('@tanstack/react-router');
vi.mock('@/lib/api/client', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/lib/api/client')>()),
    fetchApi: vi.fn()
}));
// The global setup stubs only `*Icon` names; the accommodations columns import a
// non-icon export (`getAccommodationTypeColorScheme`), so this file takes the
// real package and stubs nothing.
vi.mock('@repo/icons', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/icons')>())
}));
vi.mock('@/features/destinations/hooks/useDestinationPage', () => ({
    useDestinationPage: vi.fn(() => ({ entity: {}, sections: [], userPermissions: [] }))
}));
vi.mock('@/components/entity-pages/EntityPageBase', () => ({
    EntityPageBase: ({ children }: { children?: React.ReactNode }) => <>{children}</>
}));
vi.mock('@/components/entity-pages/EntityViewContent', () => ({
    EntityViewContent: () => null
}));

import { fetchApi } from '@/lib/api/client';
import { Route as AccommodationsIndex } from '@/routes/_authed/catalogo/alojamientos/index';
import {
    Route as DestinationDetail,
    DestinationRelatedLists
} from '@/routes/_authed/catalogo/destinos/$id';
import { Route as EventsIndex } from '@/routes/_authed/contenido/eventos/index';

const DESTINATION_A = '0b6f1d0e-53a1-4f0e-9b57-6a1c2d3e4f50';
const DESTINATION_B = 'f47ac10b-58cc-4372-a567-0e02b2c3d479';

const pagination = {
    page: 1,
    pageSize: 20,
    total: 1,
    totalPages: 1,
    hasNextPage: false,
    hasPreviousPage: false
};

/** Mounts the record links with a real router so the Link hrefs are the real ones. */
async function renderRelatedLists(id: string): Promise<void> {
    const root = createRootRoute({ component: () => <DestinationRelatedLists id={id} /> });
    const stubs = ['/catalogo/alojamientos', '/contenido/eventos', '/catalogo/atracciones'].map(
        (path) => createRoute({ getParentRoute: () => root, path })
    );
    const router = createRouter({
        routeTree: root.addChildren(stubs),
        history: createMemoryHistory({ initialEntries: ['/'] })
    });
    render(<RouterProvider router={router} />);
    await screen.findAllByRole('link');
}

describe('the destination record links its related lists (HOS-4181)', () => {
    it.each([
        ['destination A', DESTINATION_A],
        ['destination B', DESTINATION_B]
    ])('%s links the accommodation and event lists filtered by that destination only', async (_name, id) => {
        await renderRelatedLists(id);
        const links = screen
            .getAllByRole('link')
            .map((link) => link.getAttribute('href'))
            .filter((href): href is string => href !== null);
        expect(links).toContain(`/catalogo/alojamientos?destinationId=${id}`);
        expect(links).toContain(`/contenido/eventos?destinationId=${id}`);
        // Every link that carries the destination is one of the two filtered lists;
        // nothing else may promise a destination it does not filter by.
        expect(links.filter((href) => href.includes('destinationId='))).toEqual([
            `/catalogo/alojamientos?destinationId=${id}`,
            `/contenido/eventos?destinationId=${id}`
        ]);
        // The attractions link opens the whole catalog, with no destination promised.
        const attractionsLink = screen
            .getByText('admin-pages.destinations.related.attractions')
            .closest('a');
        expect(attractionsLink).toHaveAttribute('href', '/catalogo/atracciones');
    });

    it('names the attractions catalog, which has no destination filter', async () => {
        await renderRelatedLists(DESTINATION_A);
        expect(
            screen.getByText('admin-pages.destinations.related.attractions')
        ).toBeInTheDocument();
        const attractionsLink = screen
            .getAllByRole('link')
            .find((link) => link.textContent === 'admin-pages.destinations.related.attractions');
        expect(attractionsLink).toHaveAttribute('href', '/catalogo/atracciones');
    });
});

describe('the accommodation list honours the destinationId deep link (HOS-4181)', () => {
    beforeEach(() => vi.mocked(fetchApi).mockReset());

    /**
     * Mounts a real list route at a URL, wrapped in a fresh QueryClient: the page
     * owns its data fetching, so the mocks replace the API client, not the query
     * layer.
     */
    function mountListRoute(
        url: string,
        route: {
            readonly options: { readonly validateSearch?: unknown; readonly component?: unknown };
        }
    ): void {
        const validate = route.options.validateSearch;
        if (typeof validate !== 'function') throw new Error('Missing search validator');
        const queryClient = createTestQueryClient();
        const root = createRootRoute();
        const authed = createRoute({ getParentRoute: () => root, id: '_authed' });
        const list = createRoute({
            getParentRoute: () => authed,
            path: url.split('?')[0] === '/' ? '/' : `${url.split('?')[0]}/`,
            component: route.options.component as RouteComponent | undefined,
            validateSearch: (search: Record<string, unknown>) =>
                validate({ ...search, __TSearchSchemaInput__: 'TSearchSchemaInput' })
        });
        const router = createRouter({
            routeTree: root.addChildren([authed.addChildren([list])]),
            history: createMemoryHistory({ initialEntries: [url] })
        });
        render(
            <QueryClientProvider client={queryClient}>
                <ToastProvider>
                    <RouterProvider router={router} />
                </ToastProvider>
            </QueryClientProvider>
        );
    }

    const oneAccommodation = {
        ...mockAccommodation,
        id: 'f47ac10b-58cc-4372-a567-0e02b2c3d479',
        ownerId: '6d1c9a52-3f4b-4e8e-8a47-1b2c3d4e5f60',
        createdById: '6d1c9a52-3f4b-4e8e-8a47-1b2c3d4e5f60',
        updatedById: '6d1c9a52-3f4b-4e8e-8a47-1b2c3d4e5f60',
        destinationId: DESTINATION_A,
        location: { street: 'Valid Street', number: '10' }
    };

    const oneEvent = {
        ...mockEvent,
        id: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
        destinationId: DESTINATION_A
    };

    /** The request paths the mounted list asked the API for, in order. */
    async function requestedPaths(): Promise<readonly string[]> {
        await waitFor(() => expect(vi.mocked(fetchApi)).toHaveBeenCalled());
        return vi
            .mocked(fetchApi)
            .mock.calls.map((call) => (call[0] as { readonly path: string }).path);
    }

    it('the accommodation list asks only for the chosen destination and shows the filter as a chip', async () => {
        vi.mocked(fetchApi).mockResolvedValue({
            data: { success: true, data: { items: [oneAccommodation], pagination } },
            status: 200
        } as never);
        mountListRoute(
            `/catalogo/alojamientos?destinationId=${DESTINATION_A}`,
            AccommodationsIndex
        );

        const requested = await requestedPaths();
        expect(requested.every((path) => path.includes(`destinationId=${DESTINATION_A}`))).toBe(
            true
        );
        expect(requested.every((path) => !path.includes(DESTINATION_B))).toBe(true);

        // The chip row names the filter and holds its remove button; the label and
        // the value sit in separate spans, so assert through the accessible names.
        const chipRemove = await screen.findByRole(
            'button',
            {
                name: `Remove filter admin-filters.destinationId.label: ${DESTINATION_A}`
            },
            { timeout: 4000 }
        );
        expect(chipRemove).toBeInTheDocument();
        expect(screen.getByLabelText('admin-filters.activeFilters')).toBeInTheDocument();
    });

    it('the events list asks only for the chosen destination and shows the filter as a chip (B1)', async () => {
        vi.mocked(fetchApi).mockResolvedValue({
            data: { success: true, data: { items: [oneEvent], pagination } },
            status: 200
        } as never);
        mountListRoute(`/contenido/eventos?destinationId=${DESTINATION_A}`, EventsIndex);

        const requested = await requestedPaths();
        expect(requested.every((path) => path.includes(`destinationId=${DESTINATION_A}`))).toBe(
            true
        );
        expect(requested.every((path) => !path.includes(DESTINATION_B))).toBe(true);

        const chipRemove = await screen.findByRole(
            'button',
            {
                name: `Remove filter admin-filters.destinationId.label: ${DESTINATION_A}`
            },
            { timeout: 4000 }
        );
        expect(chipRemove).toBeInTheDocument();
        expect(screen.getByLabelText('admin-filters.activeFilters')).toBeInTheDocument();
    });

    it('lets the filter be removed, after which the accommodation list asks for every destination', async () => {
        vi.mocked(fetchApi).mockResolvedValue({
            data: { success: true, data: { items: [oneAccommodation], pagination } },
            status: 200
        } as never);
        mountListRoute(
            `/catalogo/alojamientos?destinationId=${DESTINATION_A}`,
            AccommodationsIndex
        );

        await waitFor(() => expect(vi.mocked(fetchApi)).toHaveBeenCalled());
        const remove = await screen.findByRole(
            'button',
            {
                name: `Remove filter admin-filters.destinationId.label: ${oneAccommodation.destinationId}`
            },
            { timeout: 4000 }
        );
        fireEvent.click(remove);

        await waitFor(() => expect(vi.mocked(fetchApi).mock.calls.length).toBeGreaterThan(1));
        const requested = vi
            .mocked(fetchApi)
            .mock.calls.map((call) => (call[0] as { readonly path: string }).path);
        expect(requested.at(-1)).not.toContain('destinationId');
    });

    it('lets the filter be removed, after which the events list asks for every destination (B1)', async () => {
        vi.mocked(fetchApi).mockResolvedValue({
            data: { success: true, data: { items: [oneEvent], pagination } },
            status: 200
        } as never);
        mountListRoute(`/contenido/eventos?destinationId=${DESTINATION_A}`, EventsIndex);

        await waitFor(() => expect(vi.mocked(fetchApi)).toHaveBeenCalled());
        const remove = await screen.findByRole(
            'button',
            {
                name: `Remove filter admin-filters.destinationId.label: ${DESTINATION_A}`
            },
            { timeout: 4000 }
        );
        fireEvent.click(remove);

        await waitFor(() => expect(vi.mocked(fetchApi).mock.calls.length).toBeGreaterThan(1));
        const requested = vi
            .mocked(fetchApi)
            .mock.calls.map((call) => (call[0] as { readonly path: string }).path);
        expect(requested.at(-1)).not.toContain('destinationId');
    });

    it('keeps the record route and drops the three sub-tab routes (M2)', () => {
        expect(DestinationDetail).toBeDefined();
        expect(DestinationDetail.options.component).toBeTypeOf('function');
        const destinationsRoot = resolve(
            import.meta.dirname,
            '../../../src/routes/_authed/catalogo/destinos'
        );
        expect(existsSync(resolve(destinationsRoot, '$id.tsx'))).toBe(true);
        for (const gone of ['$id_.accommodations.tsx', '$id_.events.tsx', '$id_.attractions.tsx']) {
            expect(existsSync(resolve(destinationsRoot, gone)), gone).toBe(false);
        }
    });
});
