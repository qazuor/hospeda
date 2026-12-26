/**
 * What the shared entity list shows in each state, as a table and as a grid
 * (HOS-3935, AC-F1-8.1 and AC-F1-8.2).
 */

import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useSyncExternalStore } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { EntityConfig } from '@/components/entity-list/types';
import { ToastProvider } from '@/components/ui/ToastProvider';
import { createTestQueryClient } from '../../helpers/create-test-query-client';

type Search = Record<string, unknown>;

const { fetchApi, router } = vi.hoisted(() => {
    const listeners = new Set<() => void>();
    const store = {
        search: {} as Record<string, unknown>,
        navigations: 0,
        subscribe: (listener: () => void) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        // Like the URL: a param set to undefined is not there.
        navigate: ({ search }: { search: (prev: Search) => Search }) => {
            store.navigations += 1;
            store.search = Object.fromEntries(
                Object.entries(search(store.search)).filter(([, value]) => value !== undefined)
            );
            for (const listener of listeners) listener();
        }
    };
    return { fetchApi: vi.fn(), router: store };
});

// The global setup mocks this hook to echo keys; the texts are asserted in Spanish.
vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', () => ({ fetchApi }));
vi.mock('@/hooks/use-user-permissions', () => ({ useHasPermission: () => false }));
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { readonly children: React.ReactNode }) => children
}));
vi.mock('@tanstack/react-router', () => ({
    useNavigate: () => router.navigate,
    createFileRoute: () => (options: { validateSearch: (search: Search) => Search }) => ({
        options,
        useSearch: () =>
            options.validateSearch(useSyncExternalStore(router.subscribe, () => router.search))
    })
}));

const { createEntityListPage } = await import('@/components/entity-list/EntityListPage');

type Item = { readonly id: string; readonly name: string };

const { component: ListPage } = createEntityListPage<Item>({
    name: 'things',
    entityKey: 'accommodation',
    basePath: '/things',
    apiEndpoint: '/api/v1/admin/things',
    listItemSchema: z.object({ id: z.string(), name: z.string() }),
    createColumns: () => [{ id: 'name', header: 'Nombre', accessorKey: 'name' }],
    filterBarConfig: {
        filters: [
            {
                paramKey: 'status',
                type: 'select',
                labelKey: 'status',
                defaultValue: 'ACTIVE',
                options: [{ value: 'ACTIVE', labelKey: 'active' }]
            },
            {
                paramKey: 'kind',
                type: 'select',
                labelKey: 'kind',
                options: [{ value: 'HOTEL', labelKey: 'hotel' }]
            }
        ]
    }
} as unknown as EntityConfig<Item>);

/** The status filter has a default, so "no filters" means it was cleared. */
const NO_FILTERS = { status: '__cleared__' };

const LOADING = 'Cargando...';
const LOAD_ERROR = 'No pudimos cargar la lista.';
const STALE_ERROR = 'No pudimos actualizar la lista.';
const NO_FILTER_RESULTS = 'No hay resultados con estos filtros.';
const EMPTY = 'Todavía no hay nada para mostrar.';
const ALL_STATES = [LOADING, LOAD_ERROR, STALE_ERROR, NO_FILTER_RESULTS, EMPTY];

const page = (items: readonly Item[]) => ({
    data: {
        success: true,
        data: {
            items,
            pagination: {
                page: 1,
                pageSize: 10,
                total: items.length,
                totalPages: 1,
                hasNextPage: false,
                hasPreviousPage: false
            }
        }
    }
});

/** A client error, which the list does not retry on its own. */
const failure = () => Object.assign(new Error('boom'), { status: 400 });

const ITEM: Item = { id: '1', name: 'Hotel del Río' };

function renderList(search: Search) {
    router.search = search;
    const queryClient = createTestQueryClient();
    render(
        <QueryClientProvider client={queryClient}>
            <ToastProvider>
                <ListPage />
            </ToastProvider>
        </QueryClientProvider>
    );
    return queryClient;
}

/** Asserts that exactly these states, once each, are on screen. */
function expectOnly(...expected: readonly string[]) {
    expect(ALL_STATES.flatMap((text) => screen.queryAllByText(text).map(() => text))).toEqual(
        expected
    );
}

beforeEach(() => {
    fetchApi.mockReset();
    router.navigations = 0;
});

describe.each(['table', 'grid'] as const)('entity list states, %s view', (view) => {
    it('shows the loading text while the first load runs', () => {
        fetchApi.mockReturnValue(new Promise(() => undefined));

        renderList({ view, ...NO_FILTERS });

        expectOnly(LOADING);
    });

    it('shows the error, without a toast, and loads the rows on retry', async () => {
        // Arrange
        fetchApi.mockRejectedValueOnce(failure()).mockResolvedValue(page([ITEM]));
        renderList({ view, ...NO_FILTERS });
        await screen.findByText(LOAD_ERROR);
        expectOnly(LOAD_ERROR);
        expect(document.querySelector('[data-sonner-toast]')).toBeNull();

        // Act
        fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));

        // Assert
        await screen.findByText(ITEM.name);
        expectOnly();
    });

    it('keeps the rows and warns when a refresh fails', async () => {
        // Arrange
        fetchApi.mockResolvedValueOnce(page([ITEM])).mockRejectedValue(failure());
        const queryClient = renderList({ view, ...NO_FILTERS });
        await screen.findByText(ITEM.name);

        // Act
        await act(async () => {
            await queryClient.refetchQueries();
        });

        // Assert
        await screen.findByText(STALE_ERROR);
        expectOnly(STALE_ERROR);
        expect(screen.getByText(ITEM.name)).toBeInTheDocument();
    });

    it('says there is nothing yet when nothing narrows the list', async () => {
        fetchApi.mockResolvedValue(page([]));

        renderList({ view, ...NO_FILTERS });

        await screen.findByText(EMPTY);
        expectOnly(EMPTY);
        expect(screen.queryByRole('button', { name: 'Limpiar filtros' })).toBeNull();
    });

    it.each([
        ['a filter', { ...NO_FILTERS, kind: 'HOTEL' }],
        ['a default filter', {}],
        ['a search', { ...NO_FILTERS, q: 'hotel' }],
        ['a filter and a search', { kind: 'HOTEL', q: 'hotel', page: 3 }]
    ])('offers to clear %s, both filters and search at once', async (_label, search) => {
        // Arrange
        fetchApi.mockResolvedValue(page([]));
        renderList({ view, ...search });
        await screen.findByText(NO_FILTER_RESULTS);
        expectOnly(NO_FILTER_RESULTS);

        // Act
        fireEvent.click(screen.getByRole('button', { name: 'Limpiar filtros' }));

        // Assert
        await screen.findByText(EMPTY);
        expect(router.search).toEqual({ view, status: '__cleared__', q: '', page: 1 });
        expect(router.navigations).toBe(1);
        await waitFor(() =>
            expect(fetchApi).toHaveBeenLastCalledWith({
                path: '/api/v1/admin/things?page=1&pageSize=10&sort=createdAt%3Adesc'
            })
        );
    });
});
