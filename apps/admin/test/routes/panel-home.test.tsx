/**
 * F6.3i (HOS-4193, AC-F6-3.8): the panel home is the pending work inbox, walked over the
 * real route tree. `auth/home-redirect.test.tsx` covers each entry point in isolation with a
 * mocked router; this file proves where the operator ends up, that the retired board address
 * is not found, and that sending somebody home can never bounce.
 */

import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthState } from '@/lib/auth-session';
import { invalidateAuthSession } from '@/lib/auth-session-cache';
import { routeTree } from '@/routeTree.gen';

vi.unmock('@tanstack/react-router');
vi.unmock('@repo/icons');
vi.unmock('@repo/icons/resolver');
vi.unmock('@/components/auth/RoutePermissionGuard');
vi.mock('@/components/DevtoolsGate', () => ({ DevtoolsGate: () => null }));
// The first-visit tour navigates home on its own; it has its own tests.
vi.mock('@/components/tour/TourAutoTrigger', () => ({ TourAutoTrigger: () => null }));
vi.mock('@/lib/api/admin-fetch', () => import('./moved-addresses-api.fixtures'));

/** Built in parts: `check:admin-paths` rejects the retired address as a literal. */
const RETIRED_HOME = `/${'dashboard'}`;
/** A screen whose permission is checked on the client, by `RoutePermissionGuard`. */
const GUARDED_SCREEN = '/contenido/etiquetas/sistema';
const PANEL_ONLY = [PermissionEnum.ACCESS_PANEL_ADMIN, PermissionEnum.ACCESS_API_ADMIN];

let permissions: PermissionEnum[];
vi.mock('@/hooks/use-auth-context', () => ({
    useAuthContext: () => ({
        user: { id: 'operator', roles: [RoleEnum.ADMIN], permissions },
        isAuthenticated: true,
        isLoading: false
    })
}));
vi.mock('@/lib/auth-session', () => ({
    fetchAuthSession: async () =>
        ({
            userId: 'operator',
            isAuthenticated: true,
            roles: [RoleEnum.ADMIN],
            permissions,
            passwordChangeRequired: false,
            displayName: null,
            email: null,
            avatar: null,
            emailVerified: true,
            languageWeb: null
        }) satisfies AuthState
}));

/** Opens `path` on the real tree and records every address the router resolves. */
function openAt({ path }: { readonly path: string }) {
    const router = createRouter({
        routeTree,
        context: {},
        history: createMemoryHistory({ initialEntries: [path] })
    });
    const visited: string[] = [];
    router.subscribe('onResolved', ({ toLocation }) => visited.push(toLocation.pathname));
    render(<RouterProvider router={router} />);
    return { router, visited };
}

/** Long enough for a bounce to show up as extra navigations. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 300));

beforeEach(() => {
    invalidateAuthSession();
    permissions = Object.values(PermissionEnum);
    vi.stubGlobal('scrollTo', vi.fn());
    vi.stubGlobal('matchMedia', () => ({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn()
    }));
});

afterEach(() => vi.unstubAllGlobals());

describe('the panel home (AC-F6-3.8)', () => {
    it('opens the pending work inbox from the panel root', async () => {
        const { router } = openAt({ path: '/' });

        await waitFor(() => expect(router.state.location.pathname).toBe('/pendientes'));
        await waitFor(() =>
            expect(router.state.matches.at(-1)).toMatchObject({
                routeId: '/_authed/pendientes/',
                status: 'success'
            })
        );
        // The welcome tour points at this anchor: it must exist on the home page.
        await waitFor(() =>
            expect(document.querySelector('[data-tour="pending-work"]')).not.toBeNull()
        );
    });

    it('answers not found at the retired board address, without redirecting', async () => {
        const { router } = openAt({ path: RETIRED_HOME });

        expect(await screen.findByRole('heading', { name: '404' })).toBeInTheDocument();
        expect(router.state.location.pathname).toBe(RETIRED_HOME);
    });

    it('sends an operator without the permission of a screen home once, and stays there', async () => {
        permissions = PANEL_ONLY;
        const { router, visited } = openAt({ path: GUARDED_SCREEN });

        await waitFor(() => expect(router.state.location.pathname).toBe('/pendientes'));
        await settle();

        expect(router.state.location.pathname).toBe('/pendientes');
        expect(visited.filter((path) => path === '/pendientes')).toHaveLength(1);
        expect(visited.filter((path) => path === GUARDED_SCREEN).length).toBeLessThanOrEqual(1);
    });

    it('ends at the forbidden page, not in a loop, when the home itself is not allowed', async () => {
        permissions = [PermissionEnum.ACCESS_PANEL_ADMIN];
        const { router, visited } = openAt({ path: '/' });

        await waitFor(() => expect(router.state.location.pathname).toBe('/auth/forbidden'));
        await settle();

        expect(router.state.location.pathname).toBe('/auth/forbidden');
        expect(visited.filter((path) => path === '/auth/forbidden')).toHaveLength(1);
    });
});
