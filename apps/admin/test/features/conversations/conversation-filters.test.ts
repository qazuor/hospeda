/**
 * HOS-3951 / AC-F1-9.3 — the conversations filters reach the API working.
 *
 * Two failures this pins:
 *   - The status select used to send `status`, a key `ConversationAdminSearchSchema`
 *     reserves for the lifecycle filter, so every filtered request answered 400.
 *     The status travels as `conversationStatus`.
 *   - The email filter sent `guestEmail` on every keystroke; the API schema
 *     requires a full email, so a half-typed address answered 400. The field
 *     now searches by email OR guest name (`search`), committed 300 ms after
 *     the last keystroke.
 *
 * Also covered here:
 *   - Legacy saved URLs carrying `?status=` are translated on read, and old
 *     `?guestEmail=` addresses translate to `search`.
 *   - `accommodationId` links are accepted and ignored (the API does not filter
 *     by accommodation yet — F7).
 *   - The 300 ms pause is proven with fake clocks: nothing goes out at 299 ms.
 *   - The field follows the address: back navigation and the clear button keep
 *     field, URL and list in sync (EntityListPage's debounce shape).
 *   - The search term is capped at 200 characters instead of answering 400.
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    type RouteComponent,
    RouterProvider
} from '@tanstack/react-router';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useConversations } from '@/features/conversations/hooks/useConversations';
import { Route as ConversationsRoute } from '@/routes/_authed/conversations';

vi.unmock('@tanstack/react-router');

const fetchApi = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api/client', () => ({
    fetchApi
}));

const emptyListResponse = () =>
    Promise.resolve({
        data: {
            success: true,
            data: {
                items: [],
                pagination: { page: 1, pageSize: 20, total: 0, totalPages: 0 }
            }
        }
    });

function paths(): string[] {
    return fetchApi.mock.calls.map((call) =>
        decodeURIComponent((call[0] as { path: string }).path)
    );
}

beforeEach(() => {
    fetchApi.mockReset();
    fetchApi.mockImplementation(emptyListResponse);
});

describe('useConversations request params (HOS-3951)', () => {
    function mountHook(filters: Parameters<typeof useConversations>[0]) {
        const client = new QueryClient({
            defaultOptions: { queries: { retry: false } }
        });
        let observed: ReturnType<typeof useConversations> | undefined;
        function Probe() {
            observed = useConversations(filters);
            return null;
        }
        render(createElement(QueryClientProvider, { client }, createElement(Probe)));
        return () => observed;
    }

    it('sends the status filter as conversationStatus', async () => {
        const read = mountHook({ page: 1, pageSize: 20, conversationStatus: 'OPEN' });

        await waitFor(() => expect(read()?.isSuccess).toBe(true));

        expect(paths()).toHaveLength(1);
        expect(paths()[0]).toContain('conversationStatus=OPEN');
        expect(paths()[0]).not.toContain('status=');
    });

    it('sends the guest search text as search', async () => {
        const read = mountHook({ page: 1, pageSize: 20, search: 'juana' });

        await waitFor(() => expect(read()?.isSuccess).toBe(true));

        expect(paths()[0]).toContain('search=juana');
        expect(paths()[0]).not.toContain('guestEmail=');
    });
});

describe('conversations route filters (HOS-3951)', () => {
    /**
     * Mounts the real conversations page. The shared mountListRoute helper
     * renders the bare RouterProvider, but the page reads a TanStack Query
     * cache, so the router gets wrapped in a QueryClientProvider here.
     */
    function mountAt(url: string) {
        const component: RouteComponent | undefined = ConversationsRoute.options.component;
        const validateSearch = ConversationsRoute.options.validateSearch;
        if (!component || typeof validateSearch !== 'function') {
            throw new Error('Missing conversations route component or validator');
        }
        const root = createRootRoute();
        const authed = createRoute({ getParentRoute: () => root, id: '_authed' });
        const list = createRoute({
            getParentRoute: () => authed,
            path: '/conversations/',
            component,
            validateSearch: (search) =>
                validateSearch({ ...search, __TSearchSchemaInput__: 'TSearchSchemaInput' })
        });
        const history = createMemoryHistory({ initialEntries: [url] });
        const router = createRouter({
            routeTree: root.addChildren([authed.addChildren([list])]),
            history
        });
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        render(
            createElement(
                QueryClientProvider,
                { client },
                createElement(RouterProvider, { router })
            )
        );
        return history;
    }

    it('translates legacy saved URLs with ?status= into conversationStatus', async () => {
        mountAt('/conversations?status=OPEN');

        await waitFor(() => expect(paths().length).toBeGreaterThan(0));

        expect(paths()[0]).toContain('conversationStatus=OPEN');
        expect(paths().every((p) => !p.includes('status=PENDING') && !p.includes('&status='))).toBe(
            true
        );
    });

    it('accepts accommodationId deep links without sending the filter', async () => {
        mountAt('/conversations?accommodationId=9c26f3ea-8d47-4f3e-9d1c-1f2b3c4d5e6f');

        await waitFor(() => expect(paths().length).toBeGreaterThan(0));

        expect(paths()[0]).not.toContain('accommodationId=');
    });

    it('keeps the 300 ms pause before the search text goes out (fake clocks)', async () => {
        vi.useFakeTimers();
        try {
            mountAt('/conversations');
            // Flush the initial list request without moving the fake clock past
            // the debounce window.
            await act(async () => {
                await vi.advanceTimersByTimeAsync(0);
            });
            const callsBeforeTyping = fetchApi.mock.calls.length;

            const input = screen.getByPlaceholderText(
                'conversations.filters.guestEmailPlaceholder'
            );
            fireEvent.change(input, { target: { value: 'juana@exa' } });

            // Still within the 300 ms wait: the partial text must not have gone out.
            expect(
                paths()
                    .slice(callsBeforeTyping)
                    .some((p) => p.includes('search=juana@exa'))
            ).toBe(false);

            // One millisecond short of the pause: still nothing.
            await act(async () => {
                await vi.advanceTimersByTimeAsync(299);
            });
            expect(
                paths()
                    .slice(callsBeforeTyping)
                    .some((p) => p.includes('search=juana@exa'))
            ).toBe(false);

            // The pause completes: the full text goes out as search.
            await act(async () => {
                await vi.advanceTimersByTimeAsync(1);
            });
            expect(paths().some((p) => p.includes('search=juana@exa'))).toBe(true);
            expect(paths().every((p) => !p.includes('guestEmail='))).toBe(true);
        } finally {
            vi.useRealTimers();
        }
    });

    it('follows the address: the field empties when the URL drops the filter and restores on back', async () => {
        const history = mountAt('/conversations');
        await waitFor(() => expect(paths().length).toBeGreaterThan(0));

        const input = screen.getByPlaceholderText(
            'conversations.filters.guestEmailPlaceholder'
        ) as HTMLInputElement;
        fireEvent.change(input, { target: { value: 'juana' } });
        await waitFor(() => expect(paths().some((p) => p.includes('search=juana'))).toBe(true));
        const callsWithFilter = fetchApi.mock.calls.length;

        // Leave through the menu: a bare /conversations entry. The field must
        // follow the address, the address must drop the filter, and nothing
        // may re-send the stale text (the list keeps the cached unfiltered
        // page, so TanStack does not even need a new request).
        history.push('/conversations');
        await waitFor(() => expect(input.value).toBe(''));
        expect(history.location.pathname).toBe('/conversations');
        expect(history.location.href).not.toContain('search=');
        expect(
            paths()
                .slice(callsWithFilter)
                .some((p) => p.includes('search='))
        ).toBe(false);
        expect(screen.queryByRole('button', { name: 'conversations.filters.clear' })).toBeNull();

        // Going back: the saved filter returns to the field and to the address.
        history.back();
        await waitFor(() => expect(input.value).toBe('juana'));
        expect(history.location.pathname).toBe('/conversations');
        expect(history.location.href).toContain('search=juana');
    });

    it('the clear button empties the field, the URL and the list', async () => {
        mountAt('/conversations?search=juana&conversationStatus=OPEN');
        await waitFor(() => expect(paths().length).toBeGreaterThan(0));

        const input = screen.getByPlaceholderText(
            'conversations.filters.guestEmailPlaceholder'
        ) as HTMLInputElement;
        expect(input.value).toBe('juana');

        fireEvent.click(screen.getByRole('button', { name: 'conversations.filters.clear' }));

        await waitFor(() => expect(input.value).toBe(''));
        await waitFor(() => expect(paths().at(-1)).not.toContain('search='));
        await waitFor(() => expect(paths().at(-1)).not.toContain('conversationStatus='));
    });

    it('translates legacy saved URLs with ?guestEmail= into search', async () => {
        mountAt('/conversations?guestEmail=juana%40example.test');

        await waitFor(() => expect(paths().length).toBeGreaterThan(0));

        expect(paths().at(-1)).toContain('search=juana@example.test');
        expect(paths().every((p) => !p.includes('guestEmail='))).toBe(true);
    });

    it('caps the search term at 200 characters instead of answering 400', async () => {
        mountAt(`/conversations?search=${'x'.repeat(300)}`);

        await waitFor(() => expect(paths().length).toBeGreaterThan(0));

        const term = new URL(paths().at(-1)!, 'http://localhost').searchParams.get('search') ?? '';
        expect(term).toHaveLength(200);

        const input = screen.getByPlaceholderText(
            'conversations.filters.guestEmailPlaceholder'
        ) as HTMLInputElement;
        expect(input.maxLength).toBe(200);
    });
});
