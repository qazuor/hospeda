/**
 * Mount test for admin route modules that no dedicated route test covers.
 *
 * Replaces the mount-only smoke files (access, account, content, destinations,
 * events, platform, posts, sponsors, system). Each module is rendered once. A
 * module with a marker must show that page-specific heading; a module with a
 * `null` marker is an entity view/edit page that renders nothing until its API
 * query resolves, so the only claim made for it is that it mounts without
 * throwing.
 *
 * Modules already imported by a dedicated route test are not listed here:
 * destinations/$id_.edit, events/$id_.edit, events/organizers/$id_.edit,
 * platform/critical/index, posts/$id_.edit and sponsors/$id_.edit.
 */

import { cleanup } from '@testing-library/react';
import type { ComponentType } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from './helpers/render-with-providers';

vi.mock('@tanstack/react-router', () => ({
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
            useSearch: vi.fn(() => ({ page: 1, pageSize: 20 })),
            useParams: vi.fn(() => ({ id: 'mount-test-001' })),
            useLoaderData: vi.fn(() => null)
        })
}));

type RouteModule = { Route?: { options?: { component?: ComponentType } } };

const routeLoaders = import.meta.glob<RouteModule>('../src/routes/_authed/**/*.tsx');

/** [route module under routes/_authed, page-specific heading text or null]. */
const MODULES: ReadonlyArray<readonly [string, string | null]> = [
    ['access/permissions', 'admin-pages.titles.accessPermissions'],
    ['access/roles', 'admin-pages.titles.accessRoles'],
    ['access/users/$id', null],
    ['access/users/$id_.activity', null],
    ['access/users/$id_.edit', null],
    ['access/users/$id_.permissions', null],
    ['access/users/index', 'admin-entities.list.title'],
    ['access/users/new', 'admin-entities.list.new'],
    ['account/preferences', 'ui.pages.mySettings'],
    ['account/profile', 'ui.pages.myProfile'],
    ['account/security/change-password', null],
    ['me/accommodations/index', 'admin-entities.list.title'],
    ['content/accommodation-amenities/$id', null],
    ['content/accommodation-amenities/$id_.edit', null],
    ['content/accommodation-amenities/index', 'admin-entities.list.title'],
    ['content/accommodation-amenities/new', 'Nueva Amenidad'],
    ['content/accommodation-features/$id', null],
    ['content/accommodation-features/$id_.edit', null],
    ['content/accommodation-features/index', 'admin-entities.list.title'],
    ['content/accommodation-features/new', 'Nueva Característica'],
    ['content/destination-attractions/$id', null],
    ['content/destination-attractions/$id_.edit', null],
    ['content/destination-attractions/index', 'admin-entities.list.title'],
    ['content/destination-attractions/new', 'Nueva Atracción'],
    ['destinations/$id', null],
    ['destinations/$id_.accommodations', null],
    ['destinations/$id_.attractions', null],
    ['destinations/$id_.events', null],
    ['destinations/index', 'admin-entities.list.title'],
    ['destinations/new', 'admin-entities.list.new'],
    ['events/$id', null],
    ['events/$id_.attendees', 'admin-pages.titles.eventsView'],
    ['events/$id_.tickets', 'admin-pages.titles.eventsView'],
    ['events/index', 'admin-entities.list.title'],
    ['events/locations/$id', null],
    ['events/locations/$id_.edit', null],
    ['events/locations/$id_.events', 'admin-pages.titles.eventLocations'],
    ['events/locations/index', 'admin-entities.list.title'],
    ['events/locations/new', 'Nueva Ubicación'],
    ['events/new', 'admin-entities.list.new'],
    ['events/organizers/$id', null],
    ['events/organizers/$id_.contact', 'admin-pages.titles.eventOrganizers'],
    ['events/organizers/$id_.events', 'admin-pages.titles.eventOrganizers'],
    ['events/organizers/index', 'admin-entities.list.title'],
    ['events/organizers/new', 'admin-entities.list.new'],
    ['platform/configuration/seo', 'admin-pages.titles.settingsSeo'],
    ['posts/$id', null],
    ['posts/$id_.seo', 'admin-pages.titles.postsView'],
    ['posts/$id_.sponsorship', 'admin-pages.titles.postsView'],
    ['posts/index', 'admin-entities.list.title'],
    ['posts/new', 'Nueva Publicación'],
    ['sponsor/analytics', 'admin-pages.sponsor.dashboard.analytics'],
    ['sponsor/index', 'admin-pages.sponsor.dashboard.title'],
    ['sponsor/sponsorships', null],
    ['sponsors/$id', null],
    ['sponsors/index', 'admin-entities.list.title'],
    ['sponsors/new', 'admin-entities.list.new'],
    ['notifications', 'admin-pages.notifications.title'],
    ['platform/cache/revalidation/index', 'revalidation.title']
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
