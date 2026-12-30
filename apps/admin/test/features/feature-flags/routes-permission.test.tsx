/**
 * Without `FEATURE_FLAG_MANAGE`, typing the address of any flag screen shows the
 * no-access page and asks the API for no flag (HOS-3692, AC-F3-6.6).
 */
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { adminFetch } from '@/lib/api/admin-fetch';
import type { AuthState } from '@/lib/auth-session';
import { routeTree } from '@/routeTree.gen';
import { adminFetch as answer } from '../../routes/moved-addresses-api.fixtures';

vi.unmock('@tanstack/react-router');
vi.unmock('@/hooks/use-translations');
vi.unmock('@repo/icons');
vi.unmock('@repo/icons/resolver');
vi.unmock('@/components/auth/RoutePermissionGuard');
vi.mock('@/components/DevtoolsGate', () => ({ DevtoolsGate: () => null }));
vi.mock('@/components/tour/TourAutoTrigger', () => ({ TourAutoTrigger: () => null }));
vi.mock('@/lib/api/admin-fetch', () => ({ adminFetch: vi.fn() }));

const session = vi.hoisted(() => ({
    permissions: [] as PermissionEnum[],
    auth: { user: {}, isAuthenticated: true, isLoading: false }
}));
vi.mock('@/hooks/use-auth-context', () => ({ useAuthContext: () => session.auth }));
vi.mock('@/lib/auth-session', () => ({
    fetchAuthSession: async () =>
        ({
            userId: 'operator',
            isAuthenticated: true,
            roles: [RoleEnum.ADMIN],
            permissions: session.permissions,
            passwordChangeRequired: false,
            displayName: null,
            email: null,
            avatar: null,
            emailVerified: true,
            languageWeb: null
        }) satisfies AuthState
}));

const ADDRESSES = [
    '/plataforma/flags',
    '/plataforma/flags/new',
    '/plataforma/flags/example',
    '/plataforma/flags/example/edit'
];

/** Requests of flag data. `evaluated` is what the rest of the panel reads. */
const flagRequests = () =>
    vi
        .mocked(adminFetch)
        .mock.calls.map(([{ url }]) => new URL(url).pathname)
        .filter((path) => /\/feature-flags(?!\/evaluated$)/.test(path));

function open({
    path,
    permissions
}: {
    readonly path: string;
    readonly permissions: PermissionEnum[];
}) {
    session.permissions = permissions;
    session.auth = {
        user: { id: 'operator', roles: [RoleEnum.ADMIN], permissions },
        isAuthenticated: true,
        isLoading: false
    };
    const router = createRouter({
        routeTree,
        context: {},
        history: createMemoryHistory({ initialEntries: [path] })
    });
    render(<RouterProvider router={router} />);
    return router;
}

beforeEach(() => {
    vi.mocked(adminFetch).mockImplementation(answer);
    vi.stubGlobal('scrollTo', vi.fn());
    vi.stubGlobal('matchMedia', () => ({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn()
    }));
});

afterEach(() => vi.unstubAllGlobals());

it.each(ADDRESSES)('%s shows the no-access page and asks for no flag', async (path) => {
    const router = open({
        path,
        permissions: Object.values(PermissionEnum).filter(
            (permission) => permission !== PermissionEnum.FEATURE_FLAG_MANAGE
        )
    });

    await waitFor(() => expect(router.state.location.pathname).toBe('/auth/forbidden'));
    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument();
    expect(flagRequests()).toEqual([]);
});

it('opens the list and asks for the flags with the permission', async () => {
    const router = open({
        path: '/plataforma/flags',
        permissions: [
            PermissionEnum.ACCESS_PANEL_ADMIN,
            PermissionEnum.ACCESS_API_ADMIN,
            PermissionEnum.FEATURE_FLAG_MANAGE
        ]
    });

    await waitFor(() => expect(flagRequests()).toEqual(['/api/v1/admin/feature-flags']));
    expect(router.state.location.pathname).toBe('/plataforma/flags');
});

it('opens the creation form in Spanish with the permission', async () => {
    open({
        path: '/plataforma/flags/new',
        permissions: [
            PermissionEnum.ACCESS_PANEL_ADMIN,
            PermissionEnum.ACCESS_API_ADMIN,
            PermissionEnum.FEATURE_FLAG_MANAGE
        ]
    });
    expect(await screen.findByRole('heading', { name: 'Nueva función' })).toBeInTheDocument();
});

it('opens the edit form with the flag loaded', async () => {
    open({
        path: '/plataforma/flags/example/edit',
        permissions: [
            PermissionEnum.ACCESS_PANEL_ADMIN,
            PermissionEnum.ACCESS_API_ADMIN,
            PermissionEnum.FEATURE_FLAG_MANAGE
        ]
    });
    expect(await screen.findByLabelText('Clave')).toHaveValue('example');
});

it('shows the history on the detail page and links to edit', async () => {
    open({
        path: '/plataforma/flags/example',
        permissions: [
            PermissionEnum.ACCESS_PANEL_ADMIN,
            PermissionEnum.ACCESS_API_ADMIN,
            PermissionEnum.FEATURE_FLAG_MANAGE
        ]
    });
    expect(await screen.findByRole('heading', { name: 'Historial' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Editar' })).toHaveAttribute(
        'href',
        '/plataforma/flags/example/edit'
    );
    expect(screen.queryByRole('link', { name: /audit/i })).not.toBeInTheDocument();
});
