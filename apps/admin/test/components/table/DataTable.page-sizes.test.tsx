/**
 * The rows-per-page selector offers what each list declares, and changing the
 * size goes back to page 1 (HOS-3945, AC-F1-8.4).
 */

import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useSyncExternalStore } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { EntityConfig } from '@/components/entity-list/types';
import { DataTable } from '@/components/table/DataTable';
import { createTestQueryClient } from '../../helpers/create-test-query-client';

type Row = { id: string; name: string };

function mountDataTable(overrides?: { pageSize?: number; pageSizeOptions?: readonly number[] }) {
    const onPageSizeChange = vi.fn();
    render(
        <DataTable<Row>
            columns={[{ id: 'name', header: 'Name', accessorKey: 'name' }]}
            data={[{ id: '1', name: 'One' }]}
            total={100}
            page={1}
            pageSize={overrides?.pageSize ?? 10}
            rowId={(row) => row.id}
            onPageChange={vi.fn()}
            onPageSizeChange={onPageSizeChange}
            pageSizeOptions={overrides?.pageSizeOptions}
            sort={[]}
            onSortChange={vi.fn()}
            columnVisibility={{}}
            onColumnVisibilityChange={vi.fn()}
        />
    );
    return onPageSizeChange;
}

const select = () => within(screen.getByRole('combobox', { name: 'ui.accessibility.rowsPerPage' }));

const offeredSizes = () =>
    select()
        .getAllByRole('option')
        .map((option) => Number(option.textContent));

describe('DataTable page size selector', () => {
    it('offers the sizes the list declares and reports the chosen one', () => {
        // Arrange
        const onPageSizeChange = mountDataTable({ pageSize: 5, pageSizeOptions: [5, 25, 40] });

        // Assert: only the declared sizes are offered.
        expect(offeredSizes()).toEqual([5, 25, 40]);

        // Act
        fireEvent.change(screen.getByRole('combobox', { name: 'ui.accessibility.rowsPerPage' }), {
            target: { value: '40' }
        });

        // Assert
        expect(onPageSizeChange).toHaveBeenCalledWith(40);
    });

    it('offers the shared default sizes when the list declares none', () => {
        mountDataTable();

        expect(offeredSizes()).toEqual([10, 20, 30, 50]);
    });

    it('adds the current size so the selector does not show a lie', () => {
        mountDataTable({ pageSize: 25, pageSizeOptions: [10, 50] });

        expect(offeredSizes()).toEqual([10, 25, 50]);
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

const ITEM: Row = { id: '1', name: 'Hotel del Río' };

const apiPage = (pageSize: number) => ({
    data: {
        success: true,
        data: {
            items: [ITEM],
            pagination: {
                page: 1,
                pageSize,
                total: 1,
                totalPages: 1,
                hasNextPage: false,
                hasPreviousPage: false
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
    createColumns: () => [{ id: 'name', header: 'Nombre', accessorKey: 'name' }],
    paginationConfig: { defaultPageSize: 10, allowedPageSizes: [10, 25, 40] }
} as unknown as EntityConfig<Row>);

describe('entity list page', () => {
    beforeEach(() => {
        fetchApi.mockReset();
    });

    it('uses the declared size and goes back to page 1 when it changes', async () => {
        // Arrange
        fetchApi.mockResolvedValue(apiPage(10));
        render(
            <QueryClientProvider client={createTestQueryClient()}>
                <ListPage />
            </QueryClientProvider>
        );
        await screen.findByText(ITEM.name);
        const selectElement = screen.getByRole('combobox', {
            name: 'ui.accessibility.rowsPerPage'
        }) as HTMLSelectElement;
        expect(offeredSizes()).toEqual([10, 25, 40]);

        // Act: choose a size the list declares.
        fireEvent.change(selectElement, { target: { value: '25' } });

        // Assert: the URL carries the new size, back on page 1.
        await waitFor(() => expect(router.search).toEqual({ page: 1, pageSize: 25 }));
        await waitFor(() => expect(selectElement.value).toBe('25'));
    });
});
