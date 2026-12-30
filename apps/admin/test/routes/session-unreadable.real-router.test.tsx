/**
 * HOS-4465: with the API down and a valid session, the panel shows a notice with
 * «Reintentar» instead of the login. Runs the real `/_authed` route (guard,
 * layout and error component) inside a small tree with a real router; only the
 * session read and the panel chrome are replaced.
 */
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { onlineManager, QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    Outlet,
    RouterProvider
} from '@tanstack/react-router';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Component, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { adminFetch } from '@/lib/api/admin-fetch';
import type { AuthState } from '@/lib/auth-session';
import { invalidateAuthSession } from '@/lib/auth-session-cache';

vi.unmock('@tanstack/react-router');
vi.mock('@/components/layout/AppLayout', () => ({
    AppLayout: ({ children }: { readonly children: ReactNode }) => (
        <div data-testid="panel">{children}</div>
    )
}));
vi.mock('@/contexts/auth-context', () => ({
    AuthProvider: ({ children }: { readonly children: ReactNode }) => children
}));

const { fetchSession } = vi.hoisted(() => ({ fetchSession: vi.fn() }));
vi.mock('@/lib/auth-session', () => ({
    fetchAuthSession: fetchSession,
    UNREADABLE_STATE: { isAuthenticated: false, permissions: [], roles: [], isUnreadable: true }
}));

const { Route: AuthedRoute } = await import('@/routes/_authed');
const { sessionReadGate } = await import('@/lib/session-read-gate');

const TITLE = 'admin-common.sessionRead.title';
const RETRY = { name: 'admin-common.listStates.retry' };

const VALID = {
    userId: 'u1',
    isAuthenticated: true,
    roles: [RoleEnum.SUPER_ADMIN],
    permissions: [PermissionEnum.ACCESS_PANEL_ADMIN],
    passwordChangeRequired: false,
    displayName: null,
    email: null,
    avatar: null,
    emailVerified: true,
    languageWeb: null
} satisfies AuthState;
const NO_SESSION = {
    ...VALID,
    userId: null,
    isAuthenticated: false,
    permissions: []
} satisfies AuthState;
const UNREADABLE = { ...NO_SESSION, isUnreadable: true } satisfies AuthState;

const loadData = vi.fn(async (_key: string) => 'secret row');
const runLoader = vi.fn(() => null);

class OuterBoundary extends Component<{ readonly children: ReactNode }, { message: string }> {
    override state = { message: '' };
    static getDerivedStateFromError(error: Error) {
        return { message: error.message };
    }
    override render() {
        return this.state.message ? <p>outer: {this.state.message}</p> : this.props.children;
    }
}

function renderPanel({ path }: { readonly path: string }) {
    // Same place as `GlobalErrorBoundary` in `routes/__root.tsx`.
    const root = createRootRoute({
        component: () => (
            <OuterBoundary>
                <Outlet />
            </OuterBoundary>
        )
    });
    const authedOptions = AuthedRoute.options as any;
    const authed = createRoute({ ...authedOptions, id: '_authed', getParentRoute: () => root });
    const list = createRoute({
        getParentRoute: () => authed,
        path: '/list',
        validateSearch: (search: Record<string, unknown>) => ({ sort: String(search.sort ?? '') }),
        loader: runLoader,
        component: function ListPage() {
            const { sort } = list.useSearch();
            const { data } = useQuery({
                queryKey: ['list', sort],
                queryFn: () => loadData(sort)
            });
            return (
                <>
                    <p>{data}</p>
                    <input aria-label="name" />
                </>
            );
        }
    });
    const other = createRoute({
        getParentRoute: () => authed,
        path: '/other',
        loader: runLoader,
        component: () => <p>other page</p>
    });
    const broken = createRoute({
        getParentRoute: () => authed,
        path: '/broken',
        component: () => {
            throw new Error('render bug');
        }
    });
    const signin = createRoute({
        getParentRoute: () => root,
        path: '/auth/signin',
        component: () => <p>login page</p>
    });
    const router = createRouter({
        routeTree: root.addChildren([authed.addChildren([list, other, broken]), signin]),
        history: createMemoryHistory({ initialEntries: [path] })
    });
    render(
        <QueryClientProvider client={new QueryClient()}>
            <RouterProvider router={router} />
        </QueryClientProvider>
    );
    const go = (options: any) => act(async () => void router.navigate(options));
    return { router, go };
}

beforeEach(() => {
    invalidateAuthSession();
    vi.stubGlobal('scrollTo', vi.fn());
    fetchSession.mockReset().mockResolvedValue(VALID);
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

/** Opens the list with a good session and types in its form. */
async function openListAndType() {
    const panel = renderPanel({ path: '/list?sort=a' });
    await screen.findByText('secret row');
    const input = screen.getByLabelText<HTMLInputElement>('name');
    fireEvent.change(input, { target: { value: 'unsaved' } });
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 60_000);
    return { ...panel, input };
}

describe('session that could not be read', () => {
    it('shows the notice, no protected content and no data request when entering', async () => {
        fetchSession.mockResolvedValue(UNREADABLE);
        const { router } = renderPanel({ path: '/list?sort=a' });

        expect(await screen.findByText(TITLE)).toBeInTheDocument();
        expect(screen.queryByTestId('panel')).not.toBeInTheDocument();
        expect(screen.queryByText('login page')).not.toBeInTheDocument();
        expect(router.state.location.pathname).toBe('/list');
        expect(runLoader).not.toHaveBeenCalled();
        expect(loadData).not.toHaveBeenCalled();
    });

    it('«Reintentar» stays on the notice while it fails and opens the page when it works', async () => {
        fetchSession.mockResolvedValue(UNREADABLE);
        renderPanel({ path: '/list?sort=a' });
        fireEvent.click(await screen.findByRole('button', RETRY));
        await waitFor(() => expect(fetchSession).toHaveBeenCalledTimes(2));
        await waitFor(() => expect(screen.getByRole('button', RETRY)).toBeEnabled());
        expect(loadData).not.toHaveBeenCalled();

        fetchSession.mockResolvedValue(VALID);
        fireEvent.click(screen.getByRole('button', RETRY));

        expect(await screen.findByText('secret row')).toBeVisible();
        expect(screen.queryByText(TITLE)).not.toBeInTheDocument();
    });

    it('takes the panel away when moving to another page', async () => {
        const { go } = await openListAndType();
        runLoader.mockClear();
        fetchSession.mockResolvedValue(UNREADABLE);
        await go({ to: '/other' });

        expect(await screen.findByText(TITLE)).toBeInTheDocument();
        expect(screen.queryByTestId('panel')).not.toBeInTheDocument();
        expect(runLoader).not.toHaveBeenCalled();
    });

    it('redirects to login when a background 401 invalidates an in-flight navigation read', async () => {
        const { go, router } = await openListAndType();
        runLoader.mockClear();
        let finishRead = (_value: AuthState) => {};
        const stale = new Promise<AuthState>((resolve) => {
            finishRead = resolve;
        });
        fetchSession.mockReturnValueOnce(stale).mockResolvedValue(NO_SESSION);
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 401 })));

        await go({ to: '/other' });
        await waitFor(() => expect(fetchSession).toHaveBeenCalledTimes(2));
        await act(async () => {
            await adminFetch({ url: '/api/v1/admin/feature-flags' });
            finishRead(VALID);
        });

        expect(await screen.findByText('login page')).toBeInTheDocument();
        expect(router.state.location.pathname).toBe('/auth/signin');
        expect(screen.queryByText(TITLE)).not.toBeInTheDocument();
        expect(runLoader).not.toHaveBeenCalled();
        expect(fetchSession).toHaveBeenCalledTimes(3);
    });

    it('sorting hides the page, sends nothing, and keeps the form for the retry', async () => {
        const { go, input } = await openListAndType();
        loadData.mockClear();
        runLoader.mockClear();
        fetchSession.mockResolvedValue(UNREADABLE);
        await go({ to: '/list', search: { sort: 'b' } });

        expect(await screen.findByText(TITLE)).toBeVisible();
        expect(screen.getByText('secret row')).not.toBeVisible();
        expect(onlineManager.isOnline()).toBe(false);

        fireEvent.click(screen.getByRole('button', RETRY));
        await waitFor(() => expect(fetchSession).toHaveBeenCalledTimes(3));
        await waitFor(() => expect(screen.getByRole('button', RETRY)).toBeEnabled());
        expect(loadData).not.toHaveBeenCalled();
        expect(runLoader).not.toHaveBeenCalled();

        fetchSession.mockResolvedValue(VALID);
        fireEvent.click(screen.getByRole('button', RETRY));
        await waitFor(() => expect(loadData).toHaveBeenCalledWith('b'));

        expect(screen.queryByText(TITLE)).not.toBeInTheDocument();
        expect(screen.getByLabelText('name')).toBe(input);
        expect(input).toBeVisible();
        expect(input.value).toBe('unsaved');
        expect(onlineManager.isOnline()).toBe(true);
    });

    it('goes to the login when the retry says the session is over', async () => {
        const { go } = await openListAndType();
        fetchSession.mockResolvedValue(UNREADABLE);
        await go({ to: '/list', search: { sort: 'b' } });
        fetchSession.mockResolvedValue(NO_SESSION);
        fireEvent.click(await screen.findByRole('button', RETRY));

        expect(await screen.findByText('login page')).toBeInTheDocument();
        expect(screen.queryByText(TITLE)).not.toBeInTheDocument();
        await waitFor(() => expect(sessionReadGate.getState().isHeld).toBe(false));
        expect(onlineManager.isOnline()).toBe(true);
    });

    it('a rejected read of the panel server counts as not read', async () => {
        fetchSession.mockRejectedValue(new TypeError('Failed to fetch'));
        renderPanel({ path: '/list?sort=a' });

        expect(await screen.findByText(TITLE)).toBeInTheDocument();
    });

    it('a failing hover preload does not touch the page on screen', async () => {
        const { router } = await openListAndType();
        fetchSession.mockResolvedValue(UNREADABLE);
        await act(async () => {
            await router.preloadRoute({ to: '/list', search: { sort: 'b' } } as any);
        });

        expect(screen.getByText('secret row')).toBeVisible();
        expect(screen.queryByText(TITLE)).not.toBeInTheDocument();
    });
});

describe('what does not change', () => {
    it('no session still goes to the login', async () => {
        fetchSession.mockResolvedValue(NO_SESSION);
        renderPanel({ path: '/list?sort=a' });

        expect(await screen.findByText('login page')).toBeInTheDocument();
        expect(loadData).not.toHaveBeenCalled();
    });

    it('an error of a page still reaches the boundary of the root route', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        renderPanel({ path: '/broken' });

        expect(await screen.findByText('outer: render bug')).toBeInTheDocument();
        expect(screen.queryByText(TITLE)).not.toBeInTheDocument();
    });
});
