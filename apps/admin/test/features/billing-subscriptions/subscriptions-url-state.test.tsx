import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider
} from '@tanstack/react-router';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { expect, it, vi } from 'vitest';
import type { SubscriptionsListScreen } from '@/features/billing-subscriptions/components/SubscriptionsListScreen';
import { Route } from '@/routes/_authed/billing/subscriptions';

vi.unmock('@tanstack/react-router');

vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { children: React.ReactNode }) => children
}));
vi.mock('@/features/billing-subscriptions/components/SubscriptionsListScreen', () => ({
    SubscriptionsListScreen: ({
        filters,
        onFiltersChange,
        onSearchChange
    }: ComponentProps<typeof SubscriptionsListScreen>) => (
        <>
            <output data-testid="filters">{JSON.stringify(filters)}</output>
            <button
                type="button"
                onClick={() =>
                    onFiltersChange({
                        vertical: 'venue' as NonNullable<typeof filters.vertical>,
                        page: 1
                    })
                }
            >
                Venue
            </button>
            <button
                type="button"
                onClick={() => onSearchChange('replacement')}
            >
                Search
            </button>
        </>
    )
}));

function validate(search: Record<string, unknown>) {
    const validator = Route.options.validateSearch;
    if (typeof validator !== 'function') throw new Error('Missing subscription search validator');
    return validator({ ...search, __TSearchSchemaInput__: 'TSearchSchemaInput' });
}

it('restores the same query from a shared URL', () => {
    const url = new URL(
        'https://example.test/billing/subscriptions?q=owner&vertical=venue&status=PAUSED&page=4&sort=id'
    );
    const restore = () => validate(Object.fromEntries(url.searchParams));
    expect(restore()).toEqual({
        q: 'owner',
        vertical: 'venue',
        status: 'PAUSED',
        page: 4,
        pageSize: 20
    });
    expect(restore()).toEqual(restore());
});

it('keeps valid filters while discarding invalid inputs', () => {
    expect(
        validate({
            vertical: 'venue',
            page: '-2',
            status: 'unknown',
            pageSize: '101'
        })
    ).toMatchObject({ vertical: 'venue', page: 1, pageSize: 20, status: undefined });
});

it('writes filters to history, restores Back, and replaces the current entry for search', async () => {
    const root = createRootRoute();
    const authed = createRoute({ getParentRoute: () => root, id: '_authed' });
    const list = createRoute({
        getParentRoute: () => authed,
        path: '/billing/subscriptions/',
        component: Route.options.component,
        validateSearch: validate
    });
    const history = createMemoryHistory({
        initialEntries: ['/billing/subscriptions?q=owner&status=PAUSED&page=4']
    });
    const router = createRouter({
        routeTree: root.addChildren([authed.addChildren([list])]),
        history
    });
    render(<RouterProvider router={router} />);
    expect(await screen.findByTestId('filters')).toHaveTextContent('"page":4');
    fireEvent.click(screen.getByRole('button', { name: 'Venue' }));
    await waitFor(() => expect(history.location.search).toContain('vertical=venue'));
    expect(screen.getByTestId('filters')).toHaveTextContent('"page":1');
    await act(async () => {
        history.back();
    });
    await waitFor(() => expect(screen.getByTestId('filters')).toHaveTextContent('"page":4'));
    expect(history.location.search).not.toContain('vertical=');
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => expect(history.location.search).toContain('q=replacement'));
    expect(history.canGoBack()).toBe(false);
    expect(screen.getByTestId('filters')).toHaveTextContent('"page":1');
});
