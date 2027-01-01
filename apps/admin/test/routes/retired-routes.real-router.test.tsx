import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthState } from '@/lib/auth-session';
import { routeTree } from '@/routeTree.gen';

vi.unmock('@tanstack/react-router');
vi.unmock('@repo/icons');
vi.unmock('@repo/icons/resolver');
vi.mock('@/hooks/use-auth-context', () => ({
    useAuthContext: () => ({
        user: {
            id: 'super-admin',
            roles: [RoleEnum.SUPER_ADMIN],
            permissions: Object.values(PermissionEnum)
        },
        isAuthenticated: true,
        isLoading: false
    })
}));
vi.mock('@/components/DevtoolsGate', () => ({ DevtoolsGate: () => null }));
vi.mock('@/lib/api/admin-fetch', () => ({
    adminFetch: async () => Response.json({ success: true, data: { items: [], total: 0 } })
}));
vi.mock('@/hooks/newsletter', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/hooks/newsletter')>()),
    useNewsletterCampaigns: () => ({ data: { items: [] } })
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
            languageWeb: null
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

describe('admin document and navigation', () => {
    it('sets Spanish on the actual admin document when opening a page', async () => {
        vi.spyOn(navigator, 'language', 'get').mockReturnValueOnce('en-US');
        renderAt({ path: '/comunicacion/newsletter/campanas' });

        await screen.findByRole('heading', { name: 'admin-newsletter.campaigns.title' });
        expect(document.documentElement).toHaveAttribute('lang', 'es');
    });

    it.each([
        '/contenido/lugares?search=example',
        '/contenido/lugares/example/edit'
    ])('marks only Lugares, not Eventos, at %s', async (path) => {
        renderAt({ path });

        const navigation = await screen.findByRole('navigation', { name: 'Secondary navigation' });
        expect(within(navigation).getByRole('link', { name: 'Eventos' })).not.toHaveAttribute(
            'aria-current'
        );
        expect(within(navigation).getByRole('link', { name: 'Lugares' })).toHaveAttribute(
            'aria-current',
            'page'
        );
        expect(navigation.querySelectorAll('a[aria-current="page"]')).toHaveLength(1);
    });
});

describe('retired admin routes', () => {
    it.each([
        '/me/accommodations',
        '/sponsor',
        '/sponsor/sponsorships',
        '/sponsor/analytics',
        ...['tickets', 'attendees'].map((tab) => ['', 'events', 'example', tab].join('/')),
        '/contenido/lugares/example/events',
        '/contenido/organizadores/example/events',
        '/social',
        '/social/posts',
        '/social/posts/example',
        '/social/audiences',
        '/social/batches',
        '/social/campaigns',
        '/social/credentials',
        '/social/footers',
        '/social/hashtags',
        '/social/integration-config',
        '/social/platform-formats',
        '/social/settings',
        '/social/unregistered/nested'
    ])('resolves %s as not found without a redirect', async (path) => {
        const router = renderAt({ path });

        expect(await screen.findByRole('heading', { name: '404' })).toBeInTheDocument();
        expect(router.state.location.pathname).toBe(path);
    });

    it.each([
        '/contenido/eventos',
        '/contenido/lugares',
        '/contenido/organizadores'
    ])('still resolves the detail route under %s as SUPER_ADMIN', async (basePath) => {
        const path = `${basePath}/example`;
        const router = renderAt({ path });

        await waitFor(() => {
            expect(router.state.matches.at(-1)?.routeId).toBe(`/_authed${basePath}/$id`);
            expect(router.state.matches.at(-1)?.status).toBe('success');
        });
        expect(router.state.location.pathname).toBe(path);
    });

    it('returns 404 for the retired notification inbox and keeps account preferences', async () => {
        const router = renderAt({ path: '/notifications' });
        expect(await screen.findByRole('heading', { name: '404' })).toBeInTheDocument();
        expect(router.state.location.pathname).toBe('/notifications');
        expect(router.routesByPath).toHaveProperty('/cuenta/notificaciones');
    });

    it('AC-F3-3.3: opens the full accommodations list without redirecting', async () => {
        const router = renderAt({ path: '/catalogo/alojamientos' });

        await waitFor(() => {
            expect(router.state.matches.at(-1)?.routeId).toBe('/_authed/catalogo/alojamientos/');
            expect(router.state.matches.at(-1)?.status).toBe('success');
        });
        expect(router.state.location.pathname).toBe('/catalogo/alojamientos');
    });

    it('still opens sponsor administration as SUPER_ADMIN', async () => {
        const router = renderAt({ path: '/clientes/patrocinadores' });

        await waitFor(() =>
            expect(router.state.matches.at(-1)?.routeId).toBe('/_authed/clientes/patrocinadores/')
        );
        expect(router.state.location.pathname).toBe('/clientes/patrocinadores');
        expect(router.state.matches.at(-1)?.status).toBe('success');
    });

    it('does not register a social or sponsor dashboard route in the generated tree', () => {
        const router = createRouter({ routeTree, context: {} });

        expect(
            Object.keys(router.routesByPath).filter((path) =>
                /^\/(?:social|sponsor)(?:\/|$)/.test(path)
            )
        ).toEqual([]);
    });

    it('still opens newsletter campaigns', async () => {
        const path = '/comunicacion/newsletter/campanas';
        const router = renderAt({ path });

        expect(
            await screen.findByRole('heading', { name: 'admin-newsletter.campaigns.title' })
        ).toBeInTheDocument();
        expect(router.state.location.pathname).toBe(path);
    });
});
