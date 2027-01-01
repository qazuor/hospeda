import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { validatedConfig } from '@/config/ia/validate';
import type { AuthState } from '@/lib/auth-session';
import { invalidateAuthSession } from '@/lib/auth-session-cache';
import { resolveActiveNavItem } from '@/lib/nav/resolve-active-nav-item';
import { routeTree } from '@/routeTree.gen';
import { alliesCases } from './moved-allies.fixtures';
import { billingAndOperationsCases } from './moved-billing-ops.fixtures';
import { communicationAndAiCases } from './moved-communication-ai.fixtures';
import { pendingCases } from './moved-pending.fixtures';
import { platformAndAccountCases } from './moved-platform-account.fixtures';
import { subscriptionCases } from './moved-subscriptions.fixtures';
import { userCases } from './moved-users.fixtures';

vi.unmock('@tanstack/react-router');
vi.unmock('@repo/icons');
vi.unmock('@repo/icons/resolver');
vi.unmock('@/components/auth/RoutePermissionGuard');
vi.mock('@/components/DevtoolsGate', () => ({ DevtoolsGate: () => null }));
// The first-visit tour can independently navigate to the dashboard.
vi.mock('@/components/tour/TourAutoTrigger', () => ({ TourAutoTrigger: () => null }));
vi.mock('@/lib/api/admin-fetch', () => import('./moved-addresses-api.fixtures'));

let permissions: PermissionEnum[];
let passwordChangeRequired: boolean;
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
            passwordChangeRequired,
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
    [
        'accommodations',
        '/catalogo/alojamientos',
        'aloj-list',
        [...listings, '/$id/amenities', '/$id/faqs', '/$id/occupancy', '/$id/pricing']
    ],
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
    invalidateAuthSession();
    permissions = Object.values(PermissionEnum);
    passwordChangeRequired = false;
    user = { id: 'operator', roles: [RoleEnum.ADMIN], permissions };
    vi.stubGlobal('scrollTo', vi.fn());
    vi.stubGlobal('matchMedia', () => ({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn()
    }));
});

const screenCases = [
    ...communicationAndAiCases.map((entry) => ({
        ...entry,
        sheet: 'communication and AI',
        deniedPermissions: [entry.permission]
    })),
    ...platformAndAccountCases.map((entry) => ({ ...entry, filter: undefined })),
    ...billingAndOperationsCases,
    ...alliesCases,
    ...subscriptionCases,
    ...userCases,
    ...pendingCases
];

describe('screen route migration', () => {
    it.each(screenCases)('$sheet renders $path as $title', async (entry) => {
        const router = routerAt({ path: `${entry.path}${entry.query ?? ''}` });
        const { container } = render(<RouterProvider router={router} />);
        await waitFor(() => {
            expect(
                Array.from(container.querySelectorAll('main h1, main h2'), (heading) =>
                    heading.textContent?.trim()
                )
            ).toContain(entry.title);
        });
        expect(router.state.location.pathname).toBe(entry.path);
        expect(router.state.matches.at(-1)?.routeId).toBe(entry.routeId);
        expect(router.state.matches.at(-1)?.status).toBe('success');
        if (entry.search) {
            expect(router.state.matches.at(-1)?.search).toMatchObject(entry.search);
        }
        if (entry.filter) {
            const { filter } = entry;
            await waitFor(() => expect(container.querySelector(filter)).not.toBeNull());
        }
    });

    it.each(screenCases)('$sheet returns 404 for $oldPath', async ({ oldPath }) => {
        const router = routerAt({ path: oldPath });
        render(<RouterProvider router={router} />);
        expect(await screen.findByRole('heading', { name: '404' })).toBeInTheDocument();
        expect(router.state.location.pathname).toBe(oldPath);
    });

    it.each(screenCases)('$sheet denies $path without its permission', async (entry) => {
        permissions = permissions.filter(
            (permission) => !entry.deniedPermissions.includes(permission)
        );
        user = { ...user, permissions };
        const router = routerAt({ path: entry.path });
        render(<RouterProvider router={router} />);
        await waitFor(() => expect(router.state.location.pathname).toBe(entry.denied));
    });

    it.each(screenCases)('$sheet selects $sectionId / $itemId for $path', ({
        path,
        sectionId,
        itemId
    }) => {
        expect(resolveActiveNavItem({ pathname: path, config: validatedConfig })).toEqual({
            sectionId,
            itemId
        });
    });

    it('uses the forced password screen once, then allows the new account password screen', async () => {
        const path = '/cuenta/seguridad/cambiar-clave';
        passwordChangeRequired = true;
        const router = routerAt({ path });
        await router.load();
        await waitFor(() =>
            expect(router.state.matches.at(-1)).toMatchObject({
                routeId: '/auth/change-password',
                status: 'success'
            })
        );

        passwordChangeRequired = false;
        await router.navigate({ to: path });
        expect(router.state.matches.at(-1)).toMatchObject({
            routeId: '/_authed/cuenta/seguridad/cambiar-clave',
            status: 'success'
        });
    });
});

// Old roots are expressed as segments: these are negative fixtures, not links.
const contentFamilies = [
    [
        ['posts'],
        '/contenido/blog',
        'posts-list',
        [...crud, '/$id/gallery', '/$id/seo', '/$id/sponsorship'],
        'q'
    ],
    [['comments'], '/contenido/comentarios', 'comments', ['', '/$commentId'], 'search'],
    [['platform', 'qr-codes'], '/contenido/codigos-qr', 'qr-codes', crud],
    [
        ['platform', 'tags', 'internal'],
        '/contenido/etiquetas/internas',
        'internal-tags',
        ['', '/new', '/$id/edit'],
        'q'
    ],
    [
        ['platform', 'tags', 'system'],
        '/contenido/etiquetas/sistema',
        'system-tags',
        ['', '/new', '/$id/edit']
    ],
    [
        ['tags', 'post-tags'],
        '/contenido/etiquetas/blog',
        'post-tags',
        ['', '/new', '/$id/edit'],
        'q'
    ],
    [
        ['tags', 'user-moderation'],
        '/contenido/etiquetas/usuarios',
        'user-tag-moderation',
        [''],
        'q'
    ],
    [['events', 'locations'], '/contenido/lugares', 'locaciones', crud, 'q'],
    [
        ['events', 'organizers'],
        '/contenido/organizadores',
        'organizadores',
        [...crud, '/$id/contact'],
        'q'
    ],
    [['events'], '/contenido/eventos', 'eventos-list', [...crud, '/$id/gallery', '/$id/seo'], 'q']
] as const;

const contentCases = contentFamilies.flatMap(([old, base, itemId, suffixes, filter]) =>
    suffixes.map((suffix) => {
        const concreteSuffix = suffix.replace(/\$(id|commentId)/, 'example');
        return {
            oldPath: `/${old.join('/')}${concreteSuffix}`,
            path: `${base}${concreteSuffix}`,
            routeId: `/_authed${base}${suffix.replace('$id/', '$id_/') || '/'}`,
            itemId,
            filter: suffix === '' ? filter : undefined
        };
    })
);

const listTitle = 'admin-entities.list.title';
const editTitle = 'admin-common.entityPage.editTitle';
const recordTitle = 'Example record';
const titles = [
    listTitle,
    'Nueva Publicación',
    recordTitle,
    editTitle,
    'admin-pages.titles.postsView',
    'admin-pages.titles.postsView',
    'admin-pages.titles.postsView',
    'comments.thread.header',
    'comments.detail.title',
    'admin-qr-codes.title',
    'admin-qr-codes.create',
    recordTitle,
    'admin-qr-codes.edit',
    listTitle,
    'Nueva etiqueta interna',
    'Editar etiqueta interna',
    'Etiquetas de sistema',
    'Nueva etiqueta de sistema',
    'Editar etiqueta de sistema',
    listTitle,
    'Nueva etiqueta de publicación',
    'Editar etiqueta de publicación',
    listTitle,
    listTitle,
    'Nueva Ubicación',
    recordTitle,
    editTitle,
    listTitle,
    'admin-entities.list.new',
    recordTitle,
    editTitle,
    'admin-pages.titles.eventOrganizers',
    listTitle,
    'admin-entities.list.new',
    recordTitle,
    editTitle,
    'admin-pages.titles.eventsView',
    'admin-pages.titles.eventsView'
];

const guardedContentScreens = [
    ['/contenido/blog/new', [PermissionEnum.POST_CREATE]],
    ['/contenido/blog/example/edit', [PermissionEnum.POST_UPDATE]],
    [
        '/contenido/comentarios',
        [PermissionEnum.POST_COMMENT_VIEW, PermissionEnum.EVENT_COMMENT_VIEW]
    ],
    [
        '/contenido/comentarios/example',
        [PermissionEnum.POST_COMMENT_VIEW, PermissionEnum.EVENT_COMMENT_VIEW]
    ],
    ['/contenido/codigos-qr', [PermissionEnum.QR_CODE_VIEW]],
    ['/contenido/codigos-qr/example', [PermissionEnum.QR_CODE_VIEW]],
    ['/contenido/codigos-qr/new', [PermissionEnum.QR_CODE_CREATE]],
    ['/contenido/codigos-qr/example/edit', [PermissionEnum.QR_CODE_UPDATE]],
    ['/contenido/etiquetas/internas/new', [PermissionEnum.TAG_INTERNAL_CREATE]],
    ['/contenido/etiquetas/internas/example/edit', [PermissionEnum.TAG_INTERNAL_UPDATE]],
    ['/contenido/etiquetas/sistema', [PermissionEnum.TAG_SYSTEM_VIEW]],
    ['/contenido/etiquetas/sistema/new', [PermissionEnum.TAG_SYSTEM_CREATE]],
    ['/contenido/etiquetas/sistema/example/edit', [PermissionEnum.TAG_SYSTEM_UPDATE]],
    ['/contenido/etiquetas/blog/new', [PermissionEnum.POST_TAG_CREATE]],
    ['/contenido/etiquetas/blog/example/edit', [PermissionEnum.POST_TAG_UPDATE]],
    ['/contenido/lugares/new', [PermissionEnum.EVENT_LOCATION_CREATE]],
    ['/contenido/lugares/example/edit', [PermissionEnum.EVENT_LOCATION_UPDATE]],
    ['/contenido/organizadores/new', [PermissionEnum.EVENT_ORGANIZER_CREATE]],
    ['/contenido/organizadores/example/edit', [PermissionEnum.EVENT_ORGANIZER_UPDATE]],
    ['/contenido/eventos/new', [PermissionEnum.EVENT_CREATE]],
    ['/contenido/eventos/example/edit', [PermissionEnum.EVENT_UPDATE]]
] as const;

describe('content route migration', () => {
    it.each(
        contentCases.map((entry, index) => ({ ...entry, title: titles[index] }))
    )('renders the page at $path', async ({ path, title }) => {
        const router = routerAt({ path });
        const { container } = render(<RouterProvider router={router} />);
        await waitFor(() => {
            expect(router.state.location.pathname).toBe(path);
            expect(
                Array.from(container.querySelectorAll('main h1'), (heading) => heading.textContent)
            ).toContain(title);
        });
    });
    it.each(contentCases)('opens $path with panel access', async ({ path, routeId, filter }) => {
        const router = routerAt({ path: filter ? `${path}?${filter}=sample` : path });
        await router.load();
        expect(router.state.matches.at(-1)).toMatchObject({ routeId, status: 'success' });
        expect(router.state.location.pathname).toBe(path);
        if (filter)
            expect(router.state.matches.at(-1)?.search).toMatchObject({ [filter]: 'sample' });
    });

    it.each(contentCases)('returns 404 for $oldPath without redirecting', async ({ oldPath }) => {
        const router = routerAt({ path: oldPath });
        render(<RouterProvider router={router} />);
        expect(await screen.findByRole('heading', { name: '404' })).toBeInTheDocument();
        expect(router.state.location.pathname).toBe(oldPath);
    });

    it.each(contentCases)('forbids opening $path without panel access', async ({ path }) => {
        permissions = permissions.filter(
            (permission) => permission !== PermissionEnum.ACCESS_PANEL_ADMIN
        );
        const router = routerAt({ path });
        await router.load();
        await waitFor(() => expect(router.state.location.pathname).toBe('/auth/forbidden'));
    });

    it.each(contentCases)('selects the Contenido entry for $path', ({ path, itemId }) => {
        expect(resolveActiveNavItem({ pathname: path, config: validatedConfig })).toEqual({
            sectionId: 'contenido',
            itemId
        });
    });

    it.each(
        guardedContentScreens
    )('preserves the existing screen-level denial at %s', async (path, denied) => {
        permissions = permissions.filter(
            (permission) => !denied.some((required) => required === permission)
        );
        user = { ...user, permissions };
        const router = routerAt({ path });
        render(<RouterProvider router={router} />);
        await waitFor(() => expect(router.state.location.pathname).toBe('/pendientes'));
    });

    it.each([
        ['/contenido/codigos-qr', 'admin-qr-codes.search.placeholder'],
        ['/contenido/etiquetas/sistema', 'Buscar por nombre...']
    ])('renders the local search filter at %s', async (path, placeholder) => {
        const router = routerAt({ path });
        const { findByPlaceholderText } = render(<RouterProvider router={router} />);
        const input = await findByPlaceholderText(placeholder);
        expect(input).toBeEnabled();
        expect(router.state.location.pathname).toBe(path);
    });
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
