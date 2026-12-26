import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthState } from '@/lib/auth-session';
import { routeTree } from '@/routeTree.gen';

vi.unmock('@tanstack/react-router');
vi.unmock('@repo/icons');
vi.unmock('@repo/icons/resolver');
vi.mock('@/components/DevtoolsGate', () => ({ DevtoolsGate: () => null }));
vi.mock('@/lib/api/admin-fetch', () => ({
    adminFetch: async () => Response.json({ success: true, data: { items: [], total: 0 } })
}));
vi.mock('@/lib/auth-session', () => ({
    fetchAuthSession: async () =>
        ({
            userId: 'super-admin',
            isAuthenticated: true,
            roles: [RoleEnum.SUPER_ADMIN],
            permissions: Object.values(PermissionEnum),
            passwordChangeRequired: false,
            displayName: null,
            email: null,
            avatar: null,
            emailVerified: true,
            languageWeb: null,
            languageAdmin: 'es'
        }) satisfies AuthState
}));

beforeEach(() => {
    vi.stubGlobal('scrollTo', vi.fn());
    vi.stubGlobal('matchMedia', () => ({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn()
    }));
});

afterEach(() => vi.unstubAllGlobals());

function renderAt({ path }: { readonly path: string }) {
    const router = createRouter({
        routeTree,
        context: {},
        history: createMemoryHistory({ initialEntries: [path] })
    });
    render(<RouterProvider router={router} />);
    return router;
}

describe('retired sponsor dashboard URLs', () => {
    it.each([
        '/sponsor',
        '/sponsor/sponsorships',
        '/sponsor/analytics'
    ])('resolves %s as not found without a redirect', async (path) => {
        const router = renderAt({ path });

        expect(await screen.findByRole('heading', { name: '404' })).toBeInTheDocument();
        expect(router.state.location.pathname).toBe(path);
    });

    it('still opens sponsor administration as SUPER_ADMIN', async () => {
        const router = renderAt({ path: '/sponsors' });

        await waitFor(() =>
            expect(router.state.matches.at(-1)?.routeId).toBe('/_authed/sponsors/')
        );
        expect(router.state.location.pathname).toBe('/sponsors');
        expect(router.state.matches.at(-1)?.status).toBe('success');
    });
});
