/**
 * F6.1f (HOS-4174, AC-F6-1.4): the always-empty events tabs of an event
 * location and an event organizer are gone; each record links the events
 * list filtered by its own id.
 *
 * The old sub-tabs read relations the detail query never loads, so they
 * always rendered empty. Now the record link opens the real events list
 * with `locationId` or `organizerId` preselected: with data of two
 * locations and two organizers, each link asks only for the chosen one,
 * the filter shows as a chip and can be removed.
 */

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
import { mockEvent } from '../../fixtures/event.fixture';
import { createTestQueryClient } from '../../helpers/create-test-query-client';

vi.unmock('@tanstack/react-router');
vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));
vi.mock('@/features/event-locations/hooks/useEventLocationPage', () => ({
    useEventLocationPage: vi.fn(() => ({ entity: {}, sections: [], userPermissions: [] }))
}));
vi.mock('@/features/event-organizers/hooks/useEventOrganizerPage', () => ({
    useEventOrganizerPage: vi.fn(() => ({ entity: {}, sections: [], userPermissions: [] }))
}));
vi.mock('@/components/entity-pages/EntityPageBase', () => ({
    EntityPageBase: ({ children }: { children?: React.ReactNode }) => <>{children}</>
}));
vi.mock('@/components/entity-pages/EntityViewContent', () => ({
    EntityViewContent: () => null
}));

import { fetchApi } from '@/lib/api/client';
import { Route as EventsIndex } from '@/routes/_authed/contenido/eventos/index';
import {
    Route as EventLocationDetail,
    EventLocationRelatedLists
} from '@/routes/_authed/contenido/lugares/$id';
import {
    Route as EventOrganizerDetail,
    EventOrganizerRelatedLists
} from '@/routes/_authed/contenido/organizadores/$id';

const LOCATION_A = '1b6f1d0e-53a1-4f0e-9b57-6a1c2d3e4f50';
const LOCATION_B = '2b6f1d0e-53a1-4f0e-9b57-6a1c2d3e4f50';
const ORGANIZER_A = '3b6f1d0e-53a1-4f0e-9b57-6a1c2d3e4f50';
const ORGANIZER_B = '4b6f1d0e-53a1-4f0e-9b57-6a1c2d3e4f50';

const pagination = {
    page: 1,
    pageSize: 20,
    total: 1,
    totalPages: 1,
    hasNextPage: false,
    hasPreviousPage: false
};

/** Mounts the record links with a real router so the Link hrefs are the real ones. */
async function renderRelatedLists(id: string, kind: 'location' | 'organizer'): Promise<void> {
    const link =
        kind === 'location' ? (
            <EventLocationRelatedLists id={id} />
        ) : (
            <EventOrganizerRelatedLists id={id} />
        );
    const root = createRootRoute({ component: () => link });
    const stubs = ['/contenido/eventos'].map((path) =>
        createRoute({ getParentRoute: () => root, path })
    );
    const router = createRouter({
        routeTree: root.addChildren(stubs),
        history: createMemoryHistory({ initialEntries: ['/'] })
    });
    render(<RouterProvider router={router} />);
    await screen.findAllByRole('link');
}

describe('the event location and organizer records link their events (HOS-4174)', () => {
    it.each([
        ['location A', 'location', LOCATION_A],
        ['location B', 'location', LOCATION_B],
        ['organizer A', 'organizer', ORGANIZER_A],
        ['organizer B', 'organizer', ORGANIZER_B]
    ])('%s links the event list filtered by its own id only', async (_name, kind, id) => {
        await renderRelatedLists(id, kind as 'location' | 'organizer');
        const links = screen
            .getAllByRole('link')
            .map((link) => link.getAttribute('href'))
            .filter((href): href is string => href !== null);
        expect(links).toEqual([
            `/contenido/eventos?${kind === 'location' ? 'locationId' : 'organizerId'}=${id}`
        ]);
    });
});

describe('the events list honours the locationId and organizerId deep links (HOS-4174)', () => {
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

    const oneEvent = {
        ...mockEvent,
        id: '7c9e6679-7425-40de-944b-e07fc1f90ae7'
    };

    /** The request paths the mounted list asked the API for, in order. */
    async function requestedPaths(): Promise<readonly string[]> {
        await waitFor(() => expect(vi.mocked(fetchApi)).toHaveBeenCalled());
        return vi
            .mocked(fetchApi)
            .mock.calls.map((call) => (call[0] as { readonly path: string }).path);
    }

    /** The remove button of one filter chip. */
    async function chipRemove(filterKey: string, id: string): Promise<HTMLElement> {
        return screen.findByRole(
            'button',
            { name: `Remove filter admin-filters.${filterKey}.label: ${id}` },
            { timeout: 4000 }
        );
    }

    it.each([
        ['locationId', LOCATION_A, LOCATION_B],
        ['organizerId', ORGANIZER_A, ORGANIZER_B]
    ])('the events list asks only for the chosen %s and shows the filter as a chip', async (filterKey, id, other) => {
        vi.mocked(fetchApi).mockResolvedValue({
            data: { success: true, data: { items: [oneEvent], pagination } },
            status: 200
        } as never);
        mountListRoute(`/contenido/eventos?${filterKey}=${id}`, EventsIndex);

        const requested = await requestedPaths();
        expect(requested.every((path) => path.includes(`${filterKey}=${id}`))).toBe(true);
        expect(requested.every((path) => !path.includes(other))).toBe(true);

        const remove = await chipRemove(filterKey, id);
        expect(remove).toBeInTheDocument();
        expect(screen.getByLabelText('admin-filters.activeFilters')).toBeInTheDocument();
    });

    it.each([
        ['locationId', LOCATION_A, LOCATION_B],
        ['organizerId', ORGANIZER_A, ORGANIZER_B]
    ])('lets the %s filter be removed, after which the list asks for every %s', async (filterKey, id) => {
        vi.mocked(fetchApi).mockResolvedValue({
            data: { success: true, data: { items: [oneEvent], pagination } },
            status: 200
        } as never);
        mountListRoute(`/contenido/eventos?${filterKey}=${id}`, EventsIndex);

        await waitFor(() => expect(vi.mocked(fetchApi)).toHaveBeenCalled());
        const remove = await chipRemove(filterKey, id);
        fireEvent.click(remove);

        await waitFor(() => expect(vi.mocked(fetchApi).mock.calls.length).toBeGreaterThan(1));
        const requested = vi
            .mocked(fetchApi)
            .mock.calls.map((call) => (call[0] as { readonly path: string }).path);
        expect(requested.at(-1)).not.toContain(filterKey);
    });

    it('keeps the location and organizer detail routes as components (M2)', () => {
        expect(EventLocationDetail).toBeDefined();
        expect(EventLocationDetail.options.component).toBeTypeOf('function');
        expect(EventOrganizerDetail).toBeDefined();
        expect(EventOrganizerDetail.options.component).toBeTypeOf('function');
    });
});
