import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { validatedConfig } from '@/config/ia/validate';
import type { AuthState } from '@/lib/auth-session';
import { resolveActiveNavItem } from '@/lib/nav/resolve-active-nav-item';
import { routeTree } from '@/routeTree.gen';

vi.unmock('@tanstack/react-router');
vi.unmock('@repo/icons');
vi.unmock('@repo/icons/resolver');
vi.mock('@/components/DevtoolsGate', () => ({ DevtoolsGate: () => null }));
vi.mock('@/lib/api/admin-fetch', () => ({
    adminFetch: async () =>
        Response.json({
            success: true,
            data: {
                items: [],
                pagination: {
                    page: 1,
                    pageSize: 20,
                    total: 0,
                    totalPages: 0,
                    hasNextPage: false,
                    hasPreviousPage: false
                }
            }
        })
}));

let permissions: PermissionEnum[];
let user: { id: string; roles: RoleEnum[]; permissions: PermissionEnum[] };
vi.mock('@/hooks/use-auth-context', () => ({
    useAuthContext: () => ({
        user,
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

const listings = ['', '/new', '/$id', '/$id/edit', '/$id/gallery', '/$id/reviews', '/$id/seo'];
const crud = ['', '/new', '/$id', '/$id/edit'];
const families = [
    ['venues', '/catalogo/comer-y-salir', 'venue-list', listings],
    ['destinations', '/catalogo/destinos', 'destinos-list', [...crud, '/$id/faqs', '/$id/seo']],
    ['content/accommodation-amenities', '/catalogo/amenidades', 'amenidades', crud],
    ['content/accommodation-features', '/catalogo/caracteristicas', 'caracteristicas', crud],
    ['content/destination-attractions', '/catalogo/atracciones', 'atracciones', crud],
    [
        'content/points-of-interest',
        '/catalogo/puntos-de-interes',
        'puntos-de-interes',
        [...crud, '/$id/categories', '/$id/destinations']
    ],
    ['experiences', '/catalogo/experiencias', 'experience-list', [...listings, '/$id/departures']]
] as const;

const cases = families.flatMap(([old, base, itemId, suffixes]) =>
    suffixes.map((suffix) => ({
        oldPath: `/${old}${suffix.replace('$id', 'example')}`,
        path: `${base}${suffix.replace('$id', 'example')}`,
        routeId: `/_authed${base}${suffix.replace('$id/', '$id_/') || '/'}`,
        itemId,
        isList: suffix === ''
    }))
);

function routerAt({ path }: { readonly path: string }) {
    return createRouter({
        routeTree,
        context: {},
        history: createMemoryHistory({ initialEntries: [path] })
    });
}

beforeEach(() => {
    permissions = Object.values(PermissionEnum);
    user = { id: 'operator', roles: [RoleEnum.ADMIN], permissions };
    vi.stubGlobal('scrollTo', vi.fn());
    vi.stubGlobal('matchMedia', () => ({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn()
    }));
});

afterEach(() => vi.unstubAllGlobals());

describe('catalog route migration', () => {
    it.each(cases)('opens $path with panel access', async ({ path, routeId, isList }) => {
        const router = routerAt({ path: isList ? `${path}?q=sample` : path });
        await router.load();
        expect(router.state.matches.at(-1)).toMatchObject({ routeId, status: 'success' });
        expect(router.state.location.pathname).toBe(path);
        if (isList) expect(router.state.matches.at(-1)?.search).toMatchObject({ q: 'sample' });
    });

    it.each(cases)('returns 404 for $oldPath without redirecting', async ({ oldPath }) => {
        const router = routerAt({ path: oldPath });
        render(<RouterProvider router={router} />);
        expect(await screen.findByRole('heading', { name: '404' })).toBeInTheDocument();
        expect(router.state.location.pathname).toBe(oldPath);
    });

    it.each(cases)('forbids opening $path without panel access', async ({ path }) => {
        permissions = permissions.filter(
            (permission) => permission !== PermissionEnum.ACCESS_PANEL_ADMIN
        );
        const router = routerAt({ path });
        await router.load();
        await waitFor(() => expect(router.state.location.pathname).toBe('/auth/forbidden'));
    });

    it.each(cases)('selects the catalog section and menu entry for $path', ({ path, itemId }) => {
        expect(resolveActiveNavItem({ pathname: path, config: validatedConfig })).toEqual({
            sectionId: 'catalogo',
            itemId
        });
    });
});
