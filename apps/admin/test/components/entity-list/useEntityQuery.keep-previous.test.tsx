/**
 * Changing pages keeps the previous rows on screen until the new ones arrive,
 * dimmed and marked busy, instead of flashing an empty table
 * (HOS-3934, AC-F1-8.3).
 */

import { QueryClientProvider } from '@tanstack/react-query';
import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import { useSyncExternalStore } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { useEntityQuery } from '@/components/entity-list/hooks/useEntityQuery';
import type { EntityConfig, EntityQueryResponse } from '@/components/entity-list/types';
import { createTestQueryClient } from '../../helpers/create-test-query-client';

type Item = { readonly id: string; readonly name: string };

const ROW_ONE = 'Fila de la página uno';
const ROW_TWO = 'Fila de la página dos';

const hookPage = (name: string, page: number): EntityQueryResponse<Item> => ({
    data: [{ id: `row-${page}`, name }],
    total: 25,
    page,
    pageSize: 10
});

describe('useEntityQuery', () => {
    it('keeps the previous page rows on screen while the next page loads', async () => {
        // Arrange
        const queryClient = createTestQueryClient();
        let releasePage2: (() => void) | undefined;
        const queryFn = vi
            .fn()
            .mockResolvedValueOnce(hookPage(ROW_ONE, 1))
            .mockImplementationOnce(
                () =>
                    new Promise<EntityQueryResponse<Item>>((resolve) => {
                        releasePage2 = () => resolve(hookPage(ROW_TWO, 2));
                    })
            );

        const { result, rerender } = renderHook(
            ({ page }) => useEntityQuery<Item>('things', queryFn, { page, pageSize: 10 }),
            {
                initialProps: { page: 1 },
                wrapper: ({ children }) => (
                    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
                )
            }
        );

        await waitFor(() => expect(result.current.data?.data[0]?.name).toBe(ROW_ONE));
        expect(result.current.isPlaceholderData).toBe(false);

        // Act: the operator asks for page 2; its request stays pending.
        rerender({ page: 2 });

        // Assert: the previous rows stay on screen, marked as placeholder data.
        await waitFor(() => expect(result.current.isPlaceholderData).toBe(true));
        expect(result.current.data?.data[0]?.name).toBe(ROW_ONE);

        // Act: the new page arrives.
        releasePage2?.();

        // Assert: now the rows are the new page's, no longer placeholder data.
        await waitFor(() => expect(result.current.data?.data[0]?.name).toBe(ROW_TWO));
        expect(result.current.isPlaceholderData).toBe(false);
    });

    it('does not keep rows when the entity itself changes', async () => {
        // Arrange
        const queryClient = createTestQueryClient();
        let releaseOthers: (() => void) | undefined;
        const queryFn = vi
            .fn()
            .mockResolvedValueOnce(hookPage(ROW_ONE, 1))
            .mockImplementationOnce(
                () =>
                    new Promise<EntityQueryResponse<Item>>((resolve) => {
                        releaseOthers = () => resolve(hookPage(ROW_TWO, 1));
                    })
            );

        const { result, rerender } = renderHook(
            ({ name }) => useEntityQuery<Item>(name, queryFn, { page: 1, pageSize: 10 }),
            {
                initialProps: { name: 'things' },
                wrapper: ({ children }) => (
                    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
                )
            }
        );

        await waitFor(() => expect(result.current.data?.data[0]?.name).toBe(ROW_ONE));

        // Act: the same hook instance now serves another entity; its load pends.
        rerender({ name: 'others' });

        // Assert: rows of another table are not kept on screen.
        expect(result.current.data).toBeUndefined();
        expect(result.current.isPlaceholderData).toBe(false);

        // Act: the new entity's page arrives.
        releaseOthers?.();
        await waitFor(() => expect(result.current.data?.data[0]?.name).toBe(ROW_TWO));
        expect(result.current.isPlaceholderData).toBe(false);
    });
});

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

const ITEM: Item = { id: '1', name: 'Hotel del Río' };

const apiPage = (items: readonly Item[]) => ({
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

const { createEntityListPage } = await import('@/components/entity-list/EntityListPage');

const { component: ListPage } = createEntityListPage<Item>({
    name: 'things',
    entityKey: 'accommodation',
    basePath: '/things',
    apiEndpoint: '/api/v1/admin/things',
    listItemSchema: z.object({ id: z.string(), name: z.string() }),
    createColumns: () => [{ id: 'name', header: 'Nombre', accessorKey: 'name' }]
} as unknown as EntityConfig<Item>);

describe('entity list page', () => {
    beforeEach(() => {
        fetchApi.mockReset();
    });

    it('dims the loaded rows, busy and inert, while the next page loads', async () => {
        // Arrange: the page 1 request resolves; the page 2 request stays pending.
        fetchApi.mockImplementation(({ path }: { path: string }) => {
            if (path.includes('page=2')) return new Promise(() => undefined);
            return Promise.resolve(apiPage([ITEM]));
        });

        const queryClient = createTestQueryClient();
        render(
            <QueryClientProvider client={queryClient}>
                <ListPage />
            </QueryClientProvider>
        );
        await screen.findByText(ITEM.name);
        expect(document.querySelector('[aria-busy="true"]')).toBeNull();
        expect(document.querySelector('[inert]')).toBeNull();

        // Act
        act(() => {
            router.navigate({ search: (prev) => ({ ...prev, page: 2 }) });
        });

        // Assert: the previous rows stay, dimmed, busy and inert.
        expect(screen.getByText(ITEM.name)).toBeInTheDocument();
        const busy = document.querySelector('[aria-busy="true"]');
        expect(busy).not.toBeNull();
        expect(busy).toHaveAttribute('inert');
        expect(busy?.className).toContain('opacity-60');
    });
});
