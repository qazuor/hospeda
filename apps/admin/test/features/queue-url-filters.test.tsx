import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { Route as Comments } from '@/routes/_authed/contenido/comentarios';
import { Route as FixRequests } from '@/routes/_authed/content/fix-requests';
import { Route as HostTrades } from '@/routes/_authed/platform/host-trades/moderation';
import { mountListRoute } from './mount-list-route';

vi.unmock('@tanstack/react-router');

const queries = vi.hoisted(() => ({
    comments: vi.fn(),
    fixes: vi.fn(),
    reviews: vi.fn(),
    replies: vi.fn()
}));
const empty = () => ({
    data: { items: [], pagination: { page: 1, pageSize: 25, total: 0, totalPages: 3 } },
    isLoading: false
});

vi.mock('@/components/auth/RoutePermissionGuard', () => ({
    RoutePermissionGuard: ({ children }: { children: React.ReactNode }) => children
}));
vi.mock('@/components/auth/PermissionGate', () => ({
    PermissionGate: ({ children }: { children: React.ReactNode }) => children
}));
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { children: React.ReactNode }) => children
}));
vi.mock('@/hooks/use-comment-moderation', () => ({
    useCommentsList: (query: unknown) => {
        queries.comments(query);
        return empty();
    }
}));
vi.mock('@/features/listing-fix-requests/hooks/useListingFixRequests', () => ({
    useListingFixRequests: (query: unknown) => {
        queries.fixes(query);
        return empty();
    }
}));
vi.mock('@/hooks/use-host-trade-moderation', () => ({
    useHostTradeReviewsQueue: (query: unknown) => {
        queries.reviews(query);
        return empty();
    },
    useHostTradeRepliesQueue: (query: unknown) => {
        queries.replies(query);
        return empty();
    },
    useHostTradePendingCounts: () => ({}),
    useModerateHostTradeReview: () => ({}),
    useModerateHostTradeReply: () => ({})
}));

function mountComments(query: string, beforeLoad?: () => Promise<void>) {
    const validate = Comments.options.validateSearch;
    if (typeof validate !== 'function') throw new Error('Missing comment search validator');
    return mountListRoute({
        path: '/contenido/comentarios/',
        url: `/contenido/comentarios?${query}`,
        component: Comments.options.component,
        validateSearch: (search) =>
            validate({ ...search, __TSearchSchemaInput__: 'TSearchSchemaInput' }),
        beforeLoad
    });
}

it('accepts the three pending-work deep links', () => {
    const comments = Comments.options.validateSearch;
    const fixes = FixRequests.options.validateSearch;
    const trades = HostTrades.options.validateSearch;
    if (
        typeof comments !== 'function' ||
        typeof fixes !== 'function' ||
        typeof trades !== 'function'
    ) {
        throw new Error('Missing queue search validators');
    }
    expect(
        comments({
            entityType: 'POST',
            moderationState: 'PENDING',
            __TSearchSchemaInput__: 'TSearchSchemaInput'
        })
    ).toMatchObject({
        entityType: 'POST',
        moderationState: 'PENDING',
        page: 1
    });
    expect(
        fixes({ ownerReported: 'yes', __TSearchSchemaInput__: 'TSearchSchemaInput' })
    ).toMatchObject({
        ownerReported: 'yes',
        page: 1
    });
    expect(trades({ estado: 'PENDING' })).toEqual({
        estado: 'PENDING'
    });
});

it('pushes comment filters, resets the page and restores the deep link on Back', async () => {
    const history = mountComments('entityType=POST&moderationState=PENDING&page=3');
    const [, state] = await screen.findAllByRole('combobox');
    if (!state) throw new Error('Missing comment state filter');
    expect(queries.comments).toHaveBeenLastCalledWith(
        expect.objectContaining({ entityType: 'POST', moderationState: 'PENDING', page: 3 })
    );
    fireEvent.change(state, { target: { value: 'APPROVED' } });
    await waitFor(() => expect(history.location.search).toContain('moderationState=APPROVED'));
    expect(queries.comments).toHaveBeenLastCalledWith(
        expect.objectContaining({ moderationState: 'APPROVED', page: 1 })
    );
    await act(async () => history.back());
    expect(queries.comments).toHaveBeenLastCalledWith(
        expect.objectContaining({ moderationState: 'PENDING', page: 3 })
    );
});

it('types locally and replaces the URL once after a pause despite a slow guard', async () => {
    const beforeLoad = vi.fn(async () => new Promise<void>((resolve) => setTimeout(resolve, 60)));
    const history = mountComments('page=3', beforeLoad);
    const input = await screen.findByRole('searchbox');
    const initialSearch = history.location.search;
    const initialGuardCalls = beforeLoad.mock.calls.length;
    await userEvent.setup({ delay: 25 }).type(input, 'hola');
    expect(input).toHaveValue('hola');
    expect(history.location.search).toBe(initialSearch);
    expect(beforeLoad).toHaveBeenCalledTimes(initialGuardCalls);
    await waitFor(() =>
        expect(queries.comments).toHaveBeenLastCalledWith(
            expect.objectContaining({ search: 'hola', page: 1 })
        )
    );
    expect(history.location.search).toContain('search=hola');
    expect(history.canGoBack()).toBe(false);
});

it('reads numeric text from a hand-written comment address', async () => {
    mountComments('search=123');
    expect(await screen.findByRole('searchbox')).toHaveValue('123');
    expect(queries.comments).toHaveBeenLastCalledWith(expect.objectContaining({ search: '123' }));
});

it('pushes fix request filters, resets the page and retains an overdue deep link', async () => {
    const validate = FixRequests.options.validateSearch;
    if (typeof validate !== 'function') throw new Error('Missing fix request search validator');
    const history = mountListRoute({
        path: '/content/fix-requests/',
        url: '/content/fix-requests?ownerReported=yes&overdue=true&page=2',
        component: FixRequests.options.component,
        validateSearch: (search) =>
            validate({ ...search, __TSearchSchemaInput__: 'TSearchSchemaInput' })
    });
    const [vertical] = await screen.findAllByRole('combobox');
    if (!vertical) throw new Error('Missing fix request vertical filter');
    const filters = { ownerReported: 'yes', overdue: 'true' };
    expect(queries.fixes).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, filters }));
    fireEvent.change(vertical, { target: { value: 'venue' } });
    await waitFor(() => expect(history.location.search).toContain('vertical=venue'));
    expect(queries.fixes).toHaveBeenLastCalledWith(
        expect.objectContaining({ page: 1, filters: { ...filters, vertical: 'venue' } })
    );
    await act(async () => history.back());
    expect(queries.fixes).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, filters }));
});

it('pushes only the reviews filter; replies remain pending through selection and Back', async () => {
    const validateSearch = HostTrades.options.validateSearch;
    if (typeof validateSearch !== 'function') throw new Error('Missing reviews search validator');
    const history = mountListRoute({
        path: '/platform/host-trades/moderation/',
        url: '/platform/host-trades/moderation?estado=PENDING',
        component: HostTrades.options.component,
        validateSearch
    });
    const reviewState = await screen.findByRole('combobox');
    expect(queries.reviews).toHaveBeenLastCalledWith(
        expect.objectContaining({ moderationState: 'PENDING' })
    );
    fireEvent.change(reviewState, { target: { value: 'APPROVED' } });
    await waitFor(() => expect(history.location.search).toContain('estado=APPROVED'));
    expect(queries.reviews).toHaveBeenLastCalledWith(
        expect.objectContaining({ moderationState: 'APPROVED' })
    );
    expect(queries.replies).toHaveBeenLastCalledWith(
        expect.objectContaining({ moderationState: 'PENDING' })
    );
    await act(async () => history.back());
    expect(queries.reviews).toHaveBeenLastCalledWith(
        expect.objectContaining({ moderationState: 'PENDING' })
    );
});
