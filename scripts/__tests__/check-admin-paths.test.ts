/**
 * @fileoverview Non-vacuity tests for `scripts/check-admin-paths.ts` (F6.1b / HOS-4177).
 *
 * The real repository must be clean (rule 1 holds today, rule 2's list is empty by
 * design, rule 3 has no hand-written join), and each rule is proved against a fixture
 * that reintroduces the defect it exists for: a declared address that resolves to no
 * route file, a retired prefix still in use, an email whose panel address is
 * hand-written, a `.test.tsx` file inside the routes tree taken for a route, a screen
 * outside the map, and a scan that read too few routes failing closed.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
    ADMIN_ROUTES_FILE,
    addressPatternsOf,
    adminRoutesLiterals,
    collectDeclaredAddresses,
    collectRoutePatterns,
    floorFailures,
    MIN_BASE_PATH_ADDRESSES,
    MIN_IA_ROUTE_ADDRESSES,
    MIN_ROUTES,
    mapEntryPattern,
    panelishStrings,
    RETIRED_PREFIXES,
    routePatternFromRouteFile,
    rule1Violations,
    rule2Violations,
    rule3Violations,
    scanAdminPaths
} from '../check-admin-paths';
import { stripComments } from '../check-permissive-status-asserts';
import { skipInCiWhenGuardHasOwnStep } from './helpers/guard-own-ci-step';

const ROUTES = 'apps/admin/src/routes';
const paramRoute = {
    path: `${ROUTES}/_authed/billing/subscriptions/$subscriptionId.tsx`,
    content: "createFileRoute('/_authed/billing/subscriptions/$subscriptionId')"
};
const listRoute = {
    path: `${ROUTES}/_authed/billing/settings.tsx`,
    content: "createFileRoute('/_authed/billing/settings')"
};
const MAP_SCREENS = new Set(['subscription', 'allianceLeads']);

describe('check-admin-paths (F6.1b / HOS-4177)', () => {
    it.skipIf(skipInCiWhenGuardHasOwnStep({ guard: 'check:admin-paths' }))(
        'accepts the repository as it stands',
        () => {
            const scan = scanAdminPaths();
            expect(scan.floors).toEqual([]);
            expect(scan.violations).toEqual([]);
            expect(scan.routeCount).toBeGreaterThanOrEqual(MIN_ROUTES);
        }
    );

    it('builds route addresses from file names, not from the generated tree', () => {
        expect(routePatternFromRouteFile(listRoute)).toBe('/billing/settings');
        expect(
            routePatternFromRouteFile({
                path: `${ROUTES}/_authed/billing/subscriptions/$subscriptionId_.pause.tsx`,
                content: 'createFileRoute()'
            })
        ).toBe('/billing/subscriptions/:param/pause');
        expect(
            routePatternFromRouteFile({
                path: `${ROUTES}/_authed/dashboard.lazy.tsx`,
                content: 'createFileRoute()'
            })
        ).toBe('/dashboard');
        expect(
            routePatternFromRouteFile({ path: `${ROUTES}/index.tsx`, content: 'createFileRoute()' })
        ).toBe('/');
        expect(
            routePatternFromRouteFile({
                path: `${ROUTES}/-ignored/route.tsx`,
                content: 'createFileRoute()'
            })
        ).toBeUndefined();
        expect(
            routePatternFromRouteFile({
                path: `${ROUTES}/_authed/billing/settings.tsx`,
                content: 'export const x = 1;'
            })
        ).toBeUndefined();
    });

    it('never takes a test file inside the routes tree for a route', () => {
        const testTaken = {
            path: `${ROUTES}/_authed/billing/settings.test.tsx`,
            content: "createFileRoute('/_authed/billing/settings')"
        };
        expect(routePatternFromRouteFile(testTaken)).toBeUndefined();
        expect(collectRoutePatterns([listRoute, testTaken])).toEqual(['/billing/settings']);
    });

    it('turns the map path of a param screen into a pattern with :param', () => {
        const pattern = mapEntryPattern(
            ((args: { readonly id: string }) => `/billing/subscriptions/${args.id}`) as never
        );
        expect(pattern).toBe('/billing/subscriptions/:param');
    });

    it('fails when a declared address resolves to no route file (AC-F6-2.4)', () => {
        const declared = collectDeclaredAddresses({ iaFiles: [], adminSrcFiles: [] });
        const withGhost = {
            ...declared,
            iaRoutes: [
                ...declared.iaRoutes,
                {
                    file: 'apps/admin/src/config/ia/sidebars.ts',
                    address: '/billing/no-such-screen'
                }
            ]
        };
        const violations = rule1Violations({
            declared: withGhost,
            routes: collectRoutePatterns([paramRoute, listRoute]),
            adminRoutesLiterals: new Map()
        });
        expect(violations).toContainEqual(
            expect.objectContaining({
                rule: 1,
                file: 'apps/admin/src/config/ia/sidebars.ts',
                address: '/billing/no-such-screen'
            })
        );
    });

    it('fails when a string uses a retired prefix, segment by segment', () => {
        const files = [
            {
                path: 'apps/admin/src/features/sponsors/config/sponsors.config.ts',
                content: "export const to = '/sponsor/123';"
            },
            {
                path: 'apps/admin/src/features/sponsors/config/list.ts',
                content: "export const to = '/sponsors';"
            }
        ];
        const violations = rule2Violations({ files, retiredPrefixes: ['/sponsor'] });
        expect(violations).toHaveLength(1);
        expect(violations[0]).toMatchObject({ rule: 2, address: '/sponsor/123' });
    });

    it('compares the leading chunk of a template literal against retired prefixes', () => {
        expect(panelishStrings('const a = `/sponsor/${id}/events`;')).toEqual(['/sponsor/']);
        const violations = rule2Violations({
            files: [{ path: 'apps/admin/src/lib/x.ts', content: 'const a = `/sponsor/${id}`;' }],
            retiredPrefixes: ['/sponsor']
        });
        expect(violations).toHaveLength(1);
    });

    it('reads a template-built link as an address pattern with :param slots', () => {
        expect(addressPatternsOf('const a = `/destinations/${id}/accommodations`;')).toEqual([
            '/destinations/:param/accommodations'
        ]);
        expect(addressPatternsOf('const b = `/billing/reconciliation`')).toEqual([
            '/billing/reconciliation'
        ]);
    });

    it('fails on a template-built link to a retired destination sub-tab (HOS-4181)', () => {
        const violations = rule2Violations({
            files: [
                {
                    path: 'apps/admin/src/features/destinations/components/OldTabLink.tsx',
                    content:
                        "const href = `/destinations/${id}/accommodations`; const typed = '/destinations/$id/attractions';"
                }
            ],
            retiredPrefixes: RETIRED_PREFIXES
        });
        expect(violations).toHaveLength(2);
        expect(violations[0]).toMatchObject({
            rule: 2,
            address: '/destinations/:param/accommodations'
        });
        expect(violations[1]).toMatchObject({ rule: 2, address: '/destinations/$id/attractions' });
    });

    it('fails on an email whose panel address is hand-written, existing route or not', () => {
        const email = {
            path: 'packages/notifications/src/templates/billing/hand-written.tsx',
            content: stripComments({
                source: [
                    'import { adminPanelHref } from "./staff-notice.js";',
                    'export function mail() {',
                    '    const href = adminPanelHref({',
                    '        adminUrl: props.adminUrl,',
                    "        path: '/billing/reconciliation/ghost'",
                    '    });',
                    '    return href;',
                    '}'
                ].join('\n')
            })
        };
        const violations = rule3Violations({ files: [email], mapScreens: MAP_SCREENS });
        expect(violations).toHaveLength(1);
        expect(violations[0]).toMatchObject({ rule: 3, file: email.path });
    });

    it('fails on an adminUrl deep link and on a screen outside the map', () => {
        const files = [
            {
                path: 'apps/api/src/cron/jobs/watch.job.ts',
                content: stripComments({
                    source: [
                        'const sample = {',
                        '    adminUrl: `${SAMPLE_ADMIN_URL}/alliance/leads`',
                        '};'
                    ].join('\n')
                })
            },
            {
                path: 'apps/api/src/lib/join.ts',
                content: stripComments({
                    source: [
                        'const url = buildAdminPanelUrl({',
                        '    adminUrl: env.HOSPEDA_ADMIN_URL,',
                        "    target: { screen: 'ghostScreen' }",
                        '});'
                    ].join('\n')
                })
            }
        ];
        const violations = rule3Violations({ files, mapScreens: MAP_SCREENS });
        expect(violations).toHaveLength(2);
        expect(violations[0]).toMatchObject({ rule: 3, file: files[0]?.path });
        expect(violations[1]?.reason).toContain('ghostScreen');
    });

    it('passes a rule 3 call site that takes its path from the map', () => {
        const clean = {
            path: 'apps/api/src/lib/lead-intake-ports.ts',
            content: stripComments({
                source: [
                    'import { buildAdminPanelUrl, ADMIN_PANEL_PATHS } from "@repo/config";',
                    'const url = buildAdminPanelUrl({',
                    '    adminUrl: env.HOSPEDA_ADMIN_URL,',
                    "    target: { screen: 'allianceLeads' }",
                    '});',
                    'const href = adminPanelHref({',
                    '    adminUrl: props.adminUrl,',
                    '    path: ADMIN_PANEL_PATHS.subscription.path({ id })',
                    '});'
                ].join('\n')
            })
        };
        expect(rule3Violations({ files: [clean], mapScreens: MAP_SCREENS })).toEqual([]);
    });

    it('fails closed when the scan reads fewer routes than the floor', () => {
        const failures = floorFailures({
            routes: MIN_ROUTES - 1,
            mapScreens: 10,
            adminSrcFiles: 1750,
            adminTestFiles: 368,
            configIaFiles: 23,
            apiFiles: 2241,
            notificationsFiles: 295,
            iaRouteAddresses: MIN_IA_ROUTE_ADDRESSES,
            basePathAddresses: MIN_BASE_PATH_ADDRESSES
        });
        expect(failures).toEqual([
            { checked: 'routes of the panel', minimum: MIN_ROUTES, found: MIN_ROUTES - 1 }
        ]);
    });

    it('fails closed when the declared-address floors are not met (M3)', () => {
        const failures = floorFailures({
            routes: 200,
            mapScreens: 10,
            adminSrcFiles: 1750,
            adminTestFiles: 368,
            configIaFiles: 23,
            apiFiles: 2241,
            notificationsFiles: 295,
            iaRouteAddresses: MIN_IA_ROUTE_ADDRESSES - 1,
            basePathAddresses: MIN_BASE_PATH_ADDRESSES - 1
        });
        expect(failures).toEqual([
            {
                checked: 'addresses declared by config/ia',
                minimum: MIN_IA_ROUTE_ADDRESSES,
                found: MIN_IA_ROUTE_ADDRESSES - 1
            },
            {
                checked: 'basePaths of lists',
                minimum: MIN_BASE_PATH_ADDRESSES,
                found: MIN_BASE_PATH_ADDRESSES - 1
            }
        ]);
    });

    it('resolves the ADMIN_ROUTES references config/ia makes from the entity-paths literals', () => {
        const source = readFileSync(
            resolve(import.meta.dirname, '../..', ADMIN_ROUTES_FILE),
            'utf8'
        );
        const literals = adminRoutesLiterals(source);
        expect(literals.get('dashboard.list')).toBe('/dashboard');
        expect(literals.get('subscriptions.list')).toBe('/billing/subscriptions');
    });

    it('fails when a literal address only matches a route through its parameter (I1)', () => {
        const violations = rule1Violations({
            declared: {
                mapPaths: [],
                basePaths: [],
                iaRoutes: [
                    { file: 'apps/admin/src/config/ia/sidebars.ts', address: '/events/ghost' },
                    { file: 'apps/admin/src/config/ia/sidebars.ts', address: '/events/locations' }
                ]
            },
            routes: ['/events/:param'],
            adminRoutesLiterals: new Map()
        });
        expect(violations).toHaveLength(2);
        expect(violations.every((violation) => violation.rule === 1)).toBe(true);
    });

    it('lets a template slot and a literal route match each other (I1)', () => {
        const violations = rule1Violations({
            declared: {
                mapPaths: [],
                basePaths: [],
                iaRoutes: [
                    { file: 'apps/admin/src/lib/nav/entity-paths.ts', address: '/events/:param' },
                    { file: 'apps/admin/src/lib/nav/entity-paths.ts', address: '/events/locations' }
                ]
            },
            routes: ['/events/:param', '/events/locations'],
            adminRoutesLiterals: new Map()
        });
        expect(violations).toEqual([]);
    });

    it('retires the account-data screen and the user activity tab (I2)', () => {
        expect(RETIRED_PREFIXES).toContain('/account/data');
        expect(RETIRED_PREFIXES).toContain('/access/users/$id/activity');
        const violations = rule2Violations({
            files: [
                {
                    path: 'apps/admin/src/features/account/OldLink.tsx',
                    content: "const to = '/account/data';"
                },
                {
                    path: 'apps/admin/src/features/users/OldTab.tsx',
                    content: 'const to = `/access/users/${id}/activity`;'
                }
            ],
            retiredPrefixes: RETIRED_PREFIXES
        });
        expect(violations).toHaveLength(2);
    });

    it('splits a trailing query or fragment before comparing a retired prefix (I2)', () => {
        const violations = rule2Violations({
            files: [
                {
                    path: 'apps/admin/src/features/destinations/OldTab.tsx',
                    content:
                        'const withQuery = \'/destinations/1/events?tab=rows\'; const withFragment = "/destinations/1/events#rows";'
                }
            ],
            retiredPrefixes: ['/destinations/$id/events']
        });
        expect(violations).toHaveLength(2);
    });

    it('checks the href and hrefTemplate links of config/ia against route files (I3)', () => {
        const violations = rule1Violations({
            declared: {
                mapPaths: [],
                basePaths: [],
                iaRoutes: [
                    {
                        file: 'apps/admin/src/config/ia/dashboards.ts',
                        address: '/access/ghost'
                    },
                    {
                        file: 'apps/admin/src/config/ia/dashboards.ts',
                        address: '/accommodations/:param/edit'
                    },
                    {
                        file: 'apps/admin/src/config/ia/dashboards.ts',
                        address: 'ADMIN_ROUTES.accountProfile.list'
                    }
                ]
            },
            routes: ['/accommodations/:param/edit', '/account/profile'],
            adminRoutesLiterals: new Map([['accountProfile.list', '/account/profile']])
        });
        expect(violations).toHaveLength(1);
        expect(violations[0]).toMatchObject({ rule: 1, address: '/access/ghost' });
    });

    it('extracts href, hrefTemplate slots and ADMIN_ROUTES refs from config/ia (I3)', () => {
        const declared = collectDeclaredAddresses({
            iaFiles: [
                {
                    path: 'apps/admin/src/config/ia/dashboards.ts',
                    content:
                        "href: '/account/profile', hrefTemplate: '/accommodations/{id}/edit', href: ADMIN_ROUTES.accountProfile.list"
                }
            ],
            adminSrcFiles: []
        });
        const dashboards = declared.iaRoutes.filter(
            (entry) => entry.file === 'apps/admin/src/config/ia/dashboards.ts'
        );
        expect(dashboards).toEqual([
            { file: 'apps/admin/src/config/ia/dashboards.ts', address: '/account/profile' },
            {
                file: 'apps/admin/src/config/ia/dashboards.ts',
                address: '/accommodations/:param/edit'
            },
            {
                file: 'apps/admin/src/config/ia/dashboards.ts',
                address: 'ADMIN_ROUTES.accountProfile.list'
            }
        ]);
    });

    it('pins every dashboard link of config/ia to a real route (I3)', () => {
        const routesRoot = resolve(import.meta.dirname, '../..', 'apps/admin/src/routes');
        const routeFiles = readdirSync(routesRoot, { recursive: true, encoding: 'utf8' })
            .filter((file) => /\.(?:ts|tsx)$/.test(file) && !/\.test\.|routeTree\.gen/.test(file))
            .map((file) => ({
                path: `apps/admin/src/routes/${file.replaceAll('\\', '/')}`,
                content: readFileSync(resolve(routesRoot, file), 'utf8')
            }));
        const routes = collectRoutePatterns(routeFiles);
        const source = readFileSync(
            resolve(import.meta.dirname, '../..', 'apps/admin/src/config/ia/dashboards.ts'),
            'utf8'
        );
        const declared = collectDeclaredAddresses({
            iaFiles: [
                {
                    path: 'apps/admin/src/config/ia/dashboards.ts',
                    content: stripComments({ source })
                }
            ],
            adminSrcFiles: []
        });
        const literals = adminRoutesLiterals(
            stripComments({
                source: readFileSync(
                    resolve(import.meta.dirname, '../..', ADMIN_ROUTES_FILE),
                    'utf8'
                )
            })
        );
        expect(rule1Violations({ declared, routes, adminRoutesLiterals: literals })).toEqual([]);
    });

    it('fails on every hand-built join around an admin URL base (B2)', () => {
        const forms = [
            'const href = `${props.adminUrl}/billing/ghost`;',
            "const href = env.HOSPEDA_ADMIN_URL + '/billing/ghost';",
            'const adminUrl = `${props.baseUrl}/billing/ghost`;',
            '<StaffNotice adminUrl={`${props.baseUrl}/billing/ghost`} />;'
        ];
        for (const form of forms) {
            const violations = rule3Violations({
                files: [
                    {
                        path: 'packages/notifications/src/templates/billing/hand-built.tsx',
                        content: stripComments({ source: form })
                    }
                ],
                mapScreens: MAP_SCREENS
            });
            expect(violations, form).toHaveLength(1);
            expect(violations[0]).toMatchObject({ rule: 3 });
        }
    });

    it('passes the shared builder joined next to an admin URL base (B2)', () => {
        const shared = {
            path: 'packages/notifications/src/templates/billing/reconciliation-summary-rows.tsx',
            content: stripComments({
                source: [
                    'const href =',
                    '    `${context.adminUrl}${ADMIN_PANEL_PATHS.reconciliationMark.path({ id: markId })}`;'
                ].join('\n')
            })
        };
        expect(rule3Violations({ files: [shared], mapScreens: MAP_SCREENS })).toEqual([]);
    });

    it('finds the retired address after a stray apostrophe on the same line (M7)', () => {
        const violations = rule2Violations({
            files: [
                {
                    path: 'apps/admin/src/features/x/Link.tsx',
                    content: "<p>Don't</p><Link to='/events/ghost'/>"
                }
            ],
            retiredPrefixes: ['/events/ghost']
        });
        expect(violations).toHaveLength(1);
        expect(violations[0]).toMatchObject({ rule: 2, address: '/events/ghost' });
    });
});
