/**
 * HOS-4508: the shared list search box used to copy `search.q` back into the
 * field on every URL change, so the text typed while the (debounced)
 * navigation was in flight was clobbered by the value just committed.
 *
 * The field now remembers the last value IT committed (`lastCommittedQueryRef`)
 * and skips that echo — while any change that comes from outside (back
 * navigation, a link, «Limpiar») still copies the URL value into the field.
 * Same fix the conversations inbox got (HOS-3951).
 */

import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useSyncExternalStore } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { EntityConfig } from '@/components/entity-list/types';
import { ToastProvider } from '@/components/ui/ToastProvider';
import { createTestQueryClient } from '../../helpers/create-test-query-client';

type Search = Record<string, unknown>;

const { fetchApi, router } = vi.hoisted(() => {
    const listeners = new Set<() => void>();
    const store = {
        search: {} as Search,
        subscribe: (listener: () => void) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        notify: () => {
            for (const listener of listeners) listener();
        },
        // Like the real router: a navigation updates the URL asynchronously,
        // so the echo of a commit lands AFTER the field moved on.
        navigate: ({ search }: { search: (prev: Search) => Search }) => {
            const pending = Object.fromEntries(
                Object.entries(search(store.search)).filter(([, value]) => value !== undefined)
            );
            setTimeout(() => {
                store.search = pending;
                store.notify();
            }, 0);
        }
    };
    return { fetchApi: vi.fn(), router: store };
});

// The texts are asserted in Spanish (global setup echoes keys otherwise).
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

const { component: ListPage } = (
    await import('@/components/entity-list/EntityListPage')
).createEntityListPage<{ id: string; name: string }>({
    name: 'things',
    entityKey: 'accommodation',
    basePath: '/things',
    apiEndpoint: '/api/v1/admin/things',
    listItemSchema: z.object({ id: z.string(), name: z.string() }),
    createColumns: () => [
        { id: 'name', header: 'Nombre', accessorKey: 'name', enableSorting: true }
    ]
} as unknown as EntityConfig<{ id: string; name: string }>);

const ITEM = { id: '1', name: 'Hotel del Río' };

const page = () => ({
    data: {
        success: true,
        data: { items: [ITEM], pagination: { page: 1, pageSize: 10, total: 1, totalPages: 1 } }
    }
});

function renderList(search: Search) {
    router.search = search;
    render(
        <QueryClientProvider client={createTestQueryClient()}>
            <ToastProvider>
                <ListPage />
            </ToastProvider>
        </QueryClientProvider>
    );
    return screen.getByRole('searchbox', { name: 'Buscar' });
}

beforeEach(() => {
    fetchApi.mockReset();
    fetchApi.mockResolvedValue(page());
    vi.useFakeTimers();
});

afterEach(() => {
    vi.useRealTimers();
});

describe('entity list search does not clobber the text being typed (HOS-4508)', () => {
    it('requests 25 rows by default and commits a search starting at three characters', async () => {
        const input = renderList({ view: 'table' });
        expect(fetchApi).toHaveBeenCalledWith(
            expect.objectContaining({
                path: expect.stringContaining('pageSize=25')
            })
        );

        const hint = 'La búsqueda empieza con 3 caracteres.';
        expect(screen.queryByText(hint)).not.toBeInTheDocument();
        for (const value of ['h', 'ho']) {
            fireEvent.change(input, { target: { value } });
            await act(() => vi.advanceTimersByTimeAsync(501));
            expect(router.search.q).toBeUndefined();
            expect(screen.getByText(hint)).toBeVisible();
        }

        fireEvent.change(input, { target: { value: 'hot' } });
        await act(() => vi.advanceTimersByTimeAsync(501));
        expect(router.search.q).toBe('hot');
        expect(screen.queryByText(hint)).not.toBeInTheDocument();
    });
    it('keeps the typed text when the address echoes the value the field committed', () => {
        // Arrange — a fresh list with no search in the URL.
        const input = renderList({ view: 'table' });

        // Act — the operator types; the debounce commits, and while that
        // navigation is in flight the operator keeps typing.
        fireEvent.change(input, { target: { value: 'hotel' } });
        act(() => {
            vi.advanceTimersByTime(500);
        });
        fireEvent.change(input, { target: { value: 'hotel departamento' } });

        // The address lands with the value the field itself committed.
        act(() => {
            vi.advanceTimersByTime(1);
        });

        // Assert — the field was NOT reset to the echoed value.
        expect(input).toHaveValue('hotel departamento');

        // And the newer text still reaches the address afterwards.
        act(() => {
            vi.advanceTimersByTime(500);
        });
        act(() => {
            vi.advanceTimersByTime(1);
        });
        expect(router.search).toEqual({ view: 'table', q: 'hotel departamento', page: 1 });
        expect(input).toHaveValue('hotel departamento');
    });

    it('shows the URL value on an external change, like going back', () => {
        // Arrange — the operator searched something.
        const input = renderList({ view: 'table', q: 'hotel' });
        expect(input).toHaveValue('hotel');

        // Act — a navigation that does not come from the field: back, a link.
        act(() => {
            router.search = { view: 'table', q: 'destino sur' };
            router.notify();
        });

        // Assert — the field follows the address.
        expect(input).toHaveValue('destino sur');
    });

    it('shows the URL value after touching Limpiar', () => {
        // Arrange — the operator searched something.
        const input = renderList({ view: 'table', q: 'hotel departamento' });
        expect(input).toHaveValue('hotel departamento');

        // Act — the field's own clear button: the commit goes through the
        // same debounce, so the address ends with an empty search.
        fireEvent.click(screen.getByRole('button', { name: 'Limpiar' }));
        act(() => {
            vi.advanceTimersByTime(500);
        });
        act(() => {
            vi.advanceTimersByTime(1);
        });

        // Assert — field and address agree on the empty search.
        expect(input).toHaveValue('');
        expect(router.search).toEqual({ view: 'table', q: '', page: 1 });
    });
});
