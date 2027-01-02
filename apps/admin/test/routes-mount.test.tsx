/**
 * Mount test for admin route modules that no dedicated route test covers.
 *
 * Replaces the mount-only smoke files (access, account, content, destinations,
 * events, platform, posts, clientes, system). Each module is rendered once. A
 * module with a marker must show that page-specific heading; a module with a
 * `null` marker is an entity view/edit page that renders nothing until its API
 * query resolves, so the only claim made for it is that it mounts without
 * throwing.
 *
 * Modules already imported by a dedicated route test are not listed here:
 * catalogo/destinos/$id_.edit, contenido/eventos/$id_.edit, contenido/organizadores/$id_.edit,
 * plataforma/ajustes-criticos/index, contenido/blog/$id_.edit and clientes/patrocinadores/$id_.edit.
 */

import { cleanup } from '@testing-library/react';
import type { ComponentType } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from './helpers/render-with-providers';

vi.mock('@tanstack/react-router', () => ({
    stripSearchParams: vi.fn(),
    useRouter: () => ({
        navigate: vi.fn(),
        history: { push: vi.fn(), replace: vi.fn() }
    }),
    useNavigate: () => vi.fn(),
    useSearch: () => ({ page: 1, pageSize: 20 }),
    useParams: () => ({ id: 'mount-test-001' }),
    useLocation: () => ({ pathname: '/mount', search: '', hash: '' }),
    useRouterState: () => ({ location: { pathname: '/mount', search: '', hash: '' } }),
    useRouteContext: () => ({
        user: { id: 'test_user_id', name: 'Test User', email: 'test@example.com', role: 'ADMIN' },
        isAuthenticated: true
    }),
    Link: ({ children, to, ...props }: Record<string, unknown>) => (
        <a
            href={to as string}
            {...props}
        >
            {children as React.ReactNode}
        </a>
    ),
    Outlet: () => null,
    createRouter: vi.fn(),
    createRoute: vi.fn(),
    createRootRoute: vi.fn(),
    createLazyFileRoute:
        (_path: string) =>
        (routeOptions: { component: React.ComponentType; [key: string]: unknown }) => ({
            options: routeOptions
        }),
    createFileRoute:
        (_path: string) =>
        (routeOptions: { component: React.ComponentType; [key: string]: unknown }) => ({
            options: routeOptions,
            useNavigate: vi.fn(() => vi.fn()),
            useSearch: vi.fn(() => {
                const validate = routeOptions.validateSearch;
                return typeof validate === 'function' ? validate({}) : { page: 1, pageSize: 20 };
            }),
            useParams: vi.fn(() => ({ id: 'mount-test-001' })),
            useLoaderData: vi.fn(() => null)
        })
}));

type RouteModule = { Route?: { options?: { component?: ComponentType } } };

const routeLoaders = import.meta.glob<RouteModule>('../src/routes/_authed/**/*.tsx');

/** [route module under routes/_authed, page-specific heading text or null]. */
const MODULES: ReadonlyArray<readonly [string, string | null]> = [
    ['plataforma/errores', 'Errores'],
    ['pendientes/fotos/index', 'admin-pages.photoQueue.title'],
    ['plataforma/permisos', 'admin-pages.titles.accessPermissions'],
    ['plataforma/roles', 'admin-pages.titles.accessRoles'],
    ['clientes/usuarios/$id', null],
    ['clientes/suscriptores', 'admin-billing.insights.subscribers'],
    ['clientes/cobros', 'admin-billing.insights.charges.title'],
    ['clientes/pruebas', 'admin-billing.insights.trials.title'],
    ['clientes/pagos-manuales', 'admin-billing.insights.unpaid.title'],
    ['clientes/resumen', 'Resumen del negocio'],
    ['comunicacion/correo-saliente', 'admin-pages.outgoingMail.title'],
    ['plataforma/calendarios', 'admin-pages.calendarConnections.title'],
    ['plataforma/corridas', 'admin-pages.cronRuns.title'],
    ['clientes/usuarios/$id_.edit', null],
    ['clientes/usuarios/$id_.permissions', null],
    ['clientes/usuarios/index', 'admin-entities.list.title'],
    ['clientes/usuarios/new', 'admin-entities.list.new'],
    ['cuenta/preferencias', 'ui.pages.mySettings'],
    ['cuenta/perfil', 'ui.pages.myProfile'],
    ['cuenta/seguridad/cambiar-clave', null],
    ['catalogo/amenidades/$id', null],
    ['catalogo/amenidades/$id_.edit', null],
    ['catalogo/amenidades/index', 'admin-entities.list.title'],
    ['catalogo/amenidades/new', 'Nueva Amenidad'],
    ['catalogo/caracteristicas/$id', null],
    ['catalogo/caracteristicas/$id_.edit', null],
    ['catalogo/caracteristicas/index', 'admin-entities.list.title'],
    ['catalogo/caracteristicas/new', 'Nueva Característica'],
    ['catalogo/atracciones/$id', null],
    ['catalogo/atracciones/$id_.edit', null],
    ['catalogo/atracciones/index', 'admin-entities.list.title'],
    ['catalogo/atracciones/new', 'Nueva Atracción'],
    ['catalogo/destinos/$id', null],
    ['catalogo/destinos/index', 'admin-entities.list.title'],
    ['catalogo/destinos/new', 'admin-entities.list.new'],
    ['contenido/eventos/$id', null],
    ['contenido/eventos/index', 'admin-entities.list.title'],
    ['contenido/lugares/$id', null],
    ['contenido/lugares/$id_.edit', null],
    ['contenido/lugares/index', 'admin-entities.list.title'],
    ['contenido/lugares/new', 'Nueva Ubicación'],
    ['contenido/eventos/new', 'admin-entities.list.new'],
    ['contenido/organizadores/$id', null],
    ['contenido/organizadores/$id_.contact', 'admin-pages.titles.eventOrganizers'],
    ['contenido/organizadores/index', 'admin-entities.list.title'],
    ['contenido/organizadores/new', 'admin-entities.list.new'],
    ['plataforma/seo', 'admin-pages.titles.settingsSeo'],
    ['contenido/blog/$id', null],
    ['contenido/blog/$id_.seo', 'admin-pages.titles.postsView'],
    ['contenido/blog/$id_.sponsorship', 'admin-pages.titles.postsView'],
    ['contenido/blog/index', 'admin-entities.list.title'],
    ['contenido/blog/new', 'Nueva Publicación'],
    ['clientes/patrocinadores/$id', null],
    ['clientes/patrocinadores/index', 'admin-entities.list.title'],
    ['clientes/patrocinadores/new', 'admin-entities.list.new'],
    ['plataforma/cache/index', 'revalidation.title']
];

describe('admin route modules mount', () => {
    afterEach(() => {
        cleanup();
    });

    it.each(MODULES)(
        '%s',
        async (modulePath, marker) => {
            const load = routeLoaders[`../src/routes/_authed/${modulePath}.tsx`];
            expect(load, `route module not found: ${modulePath}`).toBeDefined();
            const mod = await (load as () => Promise<RouteModule>)();
            const Page = mod.Route?.options?.component;
            expect(Page, `no component in ${modulePath}`).toBeTypeOf('function');
            if (Page === undefined) {
                throw new Error(`no component in ${modulePath}`);
            }

            const screen = renderWithProviders(<Page />);

            if (marker !== null) {
                const matches = await screen.findAllByText(marker);
                expect(matches.length).toBeGreaterThan(0);
            }
        },
        20_000
    );
});
