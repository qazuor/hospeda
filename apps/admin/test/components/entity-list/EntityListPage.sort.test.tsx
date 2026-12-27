/**
 * Sorting a list goes back to page 1: the old page may not exist under the
 * new order (HOS-3936, AC-F1-8.6).
 */

import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useSyncExternalStore } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { EntityConfig } from '@/components/entity-list/types';
import { createTestQueryClient } from '../../helpers/create-test-query-client';

type Row = { id: string; name: string };

const { fetchApi, router } = vi.hoisted(() => {
    const listeners = new Set<() => void>();
    const store = {
        search: {} as Record<string, unknown>,
        navigate: ({
            search
        }: {
            search: (prev: Record<string, unknown>) => Record<string, unknown>;
        }) => {
            store.search = Object.fromEntries(
                Object.entries(search(store.search)).filter(([, value]) => value !== undefined)
            );
            for (const listener of listeners) listener();
        },
        subscribe: (listener: () => void) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
        }
    };
    return { fetchApi: vi.fn(), router: store };
});

vi.mock('@/lib/api/client', () => ({ fetchApi }));
vi.mock('@/hooks/use-user-permissions', () => ({ useHasPermission: () => false }));
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { readonly children: React.ReactNode }) => children
}));
vi.mock('@tanstack/react-router', () => ({
    useNavigate: () => router.navigate,
    createFileRoute:
        () =>
        (options: {
            validateSearch: (search: Record<string, unknown>) => Record<string, unknown>;
        }) => ({
            options,
            useSearch: () =>
                options.validateSearch(useSyncExternalStore(router.subscribe, () => router.search))
        })
}));

const ITEM: Row = { id: '1', name: 'Hotel del Río' };

const apiPage = (page: number) => ({
    data: {
        success: true,
        data: {
            items: [ITEM],
            pagination: {
                page,
                pageSize: 10,
                total: 100,
                totalPages: 10,
                hasNextPage: page < 10,
                hasPreviousPage: page > 1
            }
        }
    }
});

const { component: ListPage } = (
    await import('@/components/entity-list/EntityListPage')
).createEntityListPage<Row>({
    name: 'things',
    entityKey: 'accommodation',
    basePath: '/things',
    apiEndpoint: '/api/v1/admin/things',
    listItemSchema: z.object({ id: z.string(), name: z.string() }),
    createColumns: () => [
        { id: 'name', header: 'Nombre', accessorKey: 'name', enableSorting: true }
    ]
} as unknown as EntityConfig<Row>);

describe('entity list page sorting', () => {
    beforeEach(() => {
        fetchApi.mockReset();
        fetchApi.mockImplementation(({ path }: { path: string }) => {
            const page = Number(new URLSearchParams(path.split('?')[1]).get('page'));
            return Promise.resolve(apiPage(Number.isFinite(page) ? page : 1));
        });
    });

    it('goes back to page 1 when the sort changes from page 4', async () => {
        // Arrange: the operator is deep in the list.
        router.search = { page: 4 };
        render(
            <QueryClientProvider client={createTestQueryClient()}>
                <ListPage />
            </QueryClientProvider>
        );
        await screen.findByText(ITEM.name);
        expect(router.search).toEqual({ page: 4 });

        // Act
        act(() => {
            fireEvent.click(screen.getByRole('button', { name: 'ui.accessibility.sortColumn' }));
        });

        // Assert: back on page 1, with the new sort in the address.
        expect(router.search).toEqual({ page: 1, sort: 'name:asc' });
    });
});
