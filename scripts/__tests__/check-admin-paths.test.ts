/**
 * @fileoverview Non-vacuity tests for `scripts/check-admin-paths.ts` (F6.1b / HOS-4177 and
 * F6.1g / HOS-4179).
 *
 * The real repository must be clean (rule 1 holds today, rule 2's list is small, rule 3
 * has no hand-written join, rule 4's guide waivers cover the historic audit report), and
 * each rule is proved against a fixture that reintroduces the defect it exists for: a
 * declared address that resolves to no route file, a retired prefix still in use, an
 * email whose panel address is hand-written (template, sum — split across lines included,
 * `new URL`, text attribute, `adminBaseUrl` base), a `.test.tsx` file inside the routes
 * tree taken for a route, a screen outside the map, a web address that is not a panel
 * one, a live guide naming a retired address, and a scan that read too few routes failing
 * closed.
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
    collectSurfaceNames,
    floorFailures,
    guideKindOf,
    loadHistoricDocs,
    MIN_BASE_PATH_ADDRESSES,
    MIN_GUIDE_FILES,
    MIN_IA_ROUTE_ADDRESSES,
    MIN_ROUTES,
    mapEntryPattern,
    panelishStrings,
    RETIRED_PREFIXES,
    routePatternFromRouteFile,
    rule1Violations,
    rule2Violations,
    rule3Violations,
    rule4Violations,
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

    it.each([
        '/venues',
        '/destinations',
        '/content/accommodation-amenities',
        '/content/accommodation-features',
        '/content/destination-attractions',
        '/content/points-of-interest',
        '/experiences'
    ])('rejects stale catalog links under %s', (prefix) => {
        const address = `${prefix}/example/edit`;
        expect(
            rule2Violations({
                files: [
                    { path: 'apps/admin/src/example.tsx', content: `const to = '${address}';` }
                ],
                retiredPrefixes: RETIRED_PREFIXES
            })
        ).toEqual([expect.objectContaining({ rule: 2, address })]);
    });

    it.each([
        '/posts',
        '/newsletter/campaigns',
        '/newsletter/schedules',
        '/newsletter/subscribers',
        '/direct-emails',
        '/platform/critical/announcements',
        '/platform/critical',
        '/platform/cache/revalidation',
        '/platform/configuration/seo',
        '/platform/feature-flags',
        '/analytics/business',
        '/analytics/debug',
        '/analytics/usage',
        '/analytics/views',
        '/platform/public-stats',
        '/access/permissions',
        '/access/roles',
        '/content/moderation-terms',
        '/content/moderation-thresholds',
        '/conversations',
        '/account/notifications',
        '/account/preferences',
        '/account/profile',
        '/account/security',
        '/account/tags',
        '/platform/emails',
        '/ai/conversations',
        '/ai/credentials',
        '/ai/playground',
        '/ai/prompts',
        '/ai/settings',
        '/ai/usage',
        '/ai/whatsapp-spend',
        '/comments',
        '/platform/qr-codes',
        '/platform/tags/internal',
        '/platform/tags/system',
        '/tags/post-tags',
        '/tags/user-moderation',
        '/events',
        '/events/locations',
        '/events/organizers'
    ])('rejects stale content links under %s', (prefix) => {
        const address = `${prefix}/example`;
        const file = 'apps/admin/src/example.ts';
        expect(
            rule2Violations({
                files: [{ path: file, content: `const href = '${address}';` }],
                retiredPrefixes: RETIRED_PREFIXES
            })
        ).toEqual([expect.objectContaining({ file, address, rule: 2 })]);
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
            retiredPrefixes: ['/destinations/$id/accommodations', '/destinations/$id/attractions']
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
            e2eFiles: 232,
            webSrcFiles: 2024,
            guideFiles: MIN_GUIDE_FILES,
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
            e2eFiles: 232,
            webSrcFiles: 2024,
            guideFiles: MIN_GUIDE_FILES,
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

    it('fails closed when the rule-4 trees are read too small (F6.1g)', () => {
        const failures = floorFailures({
            routes: 200,
            mapScreens: 10,
            adminSrcFiles: 1750,
            adminTestFiles: 368,
            configIaFiles: 23,
            apiFiles: 2241,
            notificationsFiles: 295,
            e2eFiles: 10,
            webSrcFiles: 50,
            guideFiles: 3,
            iaRouteAddresses: MIN_IA_ROUTE_ADDRESSES,
            basePathAddresses: MIN_BASE_PATH_ADDRESSES
        });
        expect(failures).toEqual([
            { checked: 'files of apps/e2e', minimum: 120, found: 10 },
            { checked: 'files of apps/web/src', minimum: 1000, found: 50 },
            { checked: 'guide files', minimum: MIN_GUIDE_FILES, found: 3 }
        ]);
    });

    it('resolves the ADMIN_ROUTES references config/ia makes from the entity-paths literals', () => {
        const source = readFileSync(
            resolve(import.meta.dirname, '../..', ADMIN_ROUTES_FILE),
            'utf8'
        );
        const literals = adminRoutesLiterals(source);
        expect(literals.get('destinations.list')).toBe('/catalogo/destinos');
        expect(literals.get('subscriptions.list')).toBe('/clientes/suscripciones');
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

    it('retires account data and every old user URL without retiring the access parent', () => {
        expect(RETIRED_PREFIXES).toContain('/account/data');
        expect(RETIRED_PREFIXES).toContain('/access/users');
        const violations = rule2Violations({
            files: [
                {
                    path: 'apps/admin/src/features/account/OldLink.tsx',
                    content: "const to = '/account/data';"
                },
                ...[
                    '/access/users',
                    '/access/users/new',
                    '/access/users/example',
                    '/access/users/example/edit',
                    '/access/users/example/permissions',
                    '/access/users/example/activity',
                    '/access'
                ].map((address) => ({
                    path: 'apps/admin/src/features/users/Link.tsx',
                    content: `const to = '${address}';`
                }))
            ],
            retiredPrefixes: RETIRED_PREFIXES
        });
        expect(violations).toHaveLength(7);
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
                        file: 'apps/admin/src/config/ia/create-actions.ts',
                        address: '/access/ghost'
                    },
                    {
                        file: 'apps/admin/src/config/ia/create-actions.ts',
                        address: '/accommodations/:param/edit'
                    },
                    {
                        file: 'apps/admin/src/config/ia/create-actions.ts',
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
                    path: 'apps/admin/src/config/ia/create-actions.ts',
                    content:
                        "href: '/account/profile', hrefTemplate: '/accommodations/{id}/edit', href: ADMIN_ROUTES.accountProfile.list"
                }
            ],
            adminSrcFiles: []
        });
        const extracted = declared.iaRoutes.filter(
            (entry) => entry.file === 'apps/admin/src/config/ia/create-actions.ts'
        );
        expect(extracted).toEqual([
            { file: 'apps/admin/src/config/ia/create-actions.ts', address: '/account/profile' },
            {
                file: 'apps/admin/src/config/ia/create-actions.ts',
                address: '/accommodations/:param/edit'
            },
            {
                file: 'apps/admin/src/config/ia/create-actions.ts',
                address: 'ADMIN_ROUTES.accountProfile.list'
            }
        ]);
    });

    it('pins every quick-create link of config/ia to a real route (I3)', () => {
        const routesRoot = resolve(import.meta.dirname, '../..', 'apps/admin/src/routes');
        const routeFiles = readdirSync(routesRoot, { recursive: true, encoding: 'utf8' })
            .filter((file) => /\.(?:ts|tsx)$/.test(file) && !/\.test\.|routeTree\.gen/.test(file))
            .map((file) => ({
                path: `apps/admin/src/routes/${file.replaceAll('\\', '/')}`,
                content: readFileSync(resolve(routesRoot, file), 'utf8')
            }));
        const routes = collectRoutePatterns(routeFiles);
        const source = readFileSync(
            resolve(import.meta.dirname, '../..', 'apps/admin/src/config/ia/create-actions.ts'),
            'utf8'
        );
        const declared = collectDeclaredAddresses({
            iaFiles: [
                {
                    path: 'apps/admin/src/config/ia/create-actions.ts',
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
        expect(declared.iaRoutes.length).toBeGreaterThan(0);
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

    it('fails on a panel address built with new URL around an admin base (F6.1g)', () => {
        const forms = [
            "const url = new URL('/billing/ghost', props.adminUrl).href;",
            'const url = new URL(`/billing/${id}`, props.adminUrl);'
        ];
        for (const form of forms) {
            const violations = rule3Violations({
                files: [
                    {
                        path: 'apps/api/src/cron/jobs/watch.job.ts',
                        content: stripComments({ source: form })
                    }
                ],
                mapScreens: MAP_SCREENS
            });
            expect(violations, form).toHaveLength(1);
            expect(violations[0]).toMatchObject({ rule: 3 });
        }
        // A base that does not name the panel is not a panel join.
        const other = new URL('/billing/ghost', 'https://example.com').href;
        const clean = {
            path: 'apps/api/src/lib/x.ts',
            content: stripComments({
                source: `const base = env.HOSPEDA_SITE_URL; const url = new URL('/billing/ghost', base); // ${other}`
            })
        };
        expect(rule3Violations({ files: [clean], mapScreens: MAP_SCREENS })).toEqual([]);
    });

    it('fails on a sum split across several lines (F6.1g)', () => {
        const violations = rule3Violations({
            files: [
                {
                    path: 'packages/notifications/src/templates/billing/split.tsx',
                    content: stripComments({
                        source: [
                            'const href =',
                            '    props.adminUrl +',
                            "    '/billing/ghost';"
                        ].join('\n')
                    })
                }
            ],
            mapScreens: MAP_SCREENS
        });
        expect(violations).toHaveLength(1);
        expect(violations[0]).toMatchObject({ rule: 3 });
    });

    it('fails on a plain-text adminUrl attribute (F6.1g)', () => {
        const violations = rule3Violations({
            files: [
                {
                    path: 'packages/notifications/src/templates/billing/text-attr.tsx',
                    content: stripComments({
                        source: '<StaffNotice adminUrl="/billing/ghost" />;'
                    })
                }
            ],
            mapScreens: MAP_SCREENS
        });
        expect(violations).toHaveLength(1);
        expect(violations[0]).toMatchObject({ rule: 3 });
        // A bare base URL without a path is not a hand-written address.
        const bare = {
            path: 'packages/notifications/src/templates/billing/bare.tsx',
            content: stripComments({ source: '<StaffNotice adminUrl={props.adminUrl} />' })
        };
        expect(rule3Violations({ files: [bare], mapScreens: MAP_SCREENS })).toEqual([]);
    });

    it('sees adminBaseUrl as a panel base name (F6.1g)', () => {
        const violations = rule3Violations({
            files: [
                {
                    path: 'apps/api/src/cron/jobs/spend.job.ts',
                    content: stripComments({
                        source: "const href = adminBaseUrl + '/billing/ghost';"
                    })
                }
            ],
            mapScreens: MAP_SCREENS
        });
        expect(violations).toHaveLength(1);
        expect(violations[0]).toMatchObject({ rule: 3 });
        // Passing the base through is not a hand-written address.
        const pass = {
            path: 'apps/api/src/cron/jobs/spend.job.ts',
            content: stripComments({
                source: 'buildSpendAlertPayload({ ...input, adminBaseUrl: env.HOSPEDA_ADMIN_URL });'
            })
        };
        expect(rule3Violations({ files: [pass], mapScreens: MAP_SCREENS })).toEqual([]);
    });

    it('fails on a const base whose full URL hands a literal path, localhost included (H3)', () => {
        const violations = rule3Violations({
            files: [
                {
                    path: 'apps/api/src/cron/jobs/watch.job.ts',
                    content: stripComments({
                        source: "const adminUrl = 'http://localhost:3000/billing/ghost';"
                    })
                }
            ],
            mapScreens: MAP_SCREENS
        });
        expect(violations).toHaveLength(1);
        expect(violations[0]).toMatchObject({ rule: 3 });
    });

    it('fails on an adminUrl binding that hands a localhost URL with a path (H3)', () => {
        const violations = rule3Violations({
            files: [
                {
                    path: 'apps/api/src/cron/jobs/watch.job.ts',
                    content: stripComments({
                        source: "const mail = { adminUrl: 'http://localhost:3000/billing/ghost' };"
                    })
                }
            ],
            mapScreens: MAP_SCREENS
        });
        expect(violations).toHaveLength(1);
        expect(violations[0]).toMatchObject({ rule: 3 });
    });

    it('fails on an adminUrl binding whose host names no admin (H3)', () => {
        const violations = rule3Violations({
            files: [
                {
                    path: 'apps/api/src/cron/jobs/watch.job.ts',
                    content: stripComments({
                        source: "const mail = { adminUrl: 'https://panel.example.com/billing/ghost' };"
                    })
                }
            ],
            mapScreens: MAP_SCREENS
        });
        expect(violations).toHaveLength(1);
        expect(violations[0]).toMatchObject({ rule: 3 });
    });

    it('fails on an adminUrl binding whose path has no leading slash (H3)', () => {
        const violations = rule3Violations({
            files: [
                {
                    path: 'apps/api/src/cron/jobs/watch.job.ts',
                    content: stripComments({
                        source: "const mail = { adminUrl: 'billing/ghost' };"
                    })
                }
            ],
            mapScreens: MAP_SCREENS
        });
        expect(violations).toHaveLength(1);
        expect(violations[0]).toMatchObject({ rule: 3 });
    });

    it('fails on a JSX adminUrl attribute with a localhost URL (H3)', () => {
        const violations = rule3Violations({
            files: [
                {
                    path: 'packages/notifications/src/templates/billing/jsx-attr.tsx',
                    content: stripComments({
                        source: "<StaffNotice adminUrl={'http://localhost:3000/billing/ghost'} />;"
                    })
                }
            ],
            mapScreens: MAP_SCREENS
        });
        expect(violations).toHaveLength(1);
        expect(violations[0]).toMatchObject({ rule: 3 });
    });

    it('still passes a bare origin and a root-only join (H3)', () => {
        const files = [
            {
                path: 'apps/api/src/lib/base.ts',
                content: stripComments({ source: "const adminUrl = 'https://admin.x.com/';" })
            },
            {
                path: 'apps/api/src/lib/root.ts',
                content: stripComments({ source: 'const href = `${adminUrl}/`;' })
            }
        ];
        expect(rule3Violations({ files, mapScreens: MAP_SCREENS })).toEqual([]);
    });

    it('does not read another operand sum after an admin base name (M3)', () => {
        const clean = {
            path: 'apps/api/src/lib/links.ts',
            content: stripComments({
                source: "const links = { a: adminUrl, b: webUrl + '/es/precios' };"
            })
        };
        expect(rule3Violations({ files: [clean], mapScreens: MAP_SCREENS })).toEqual([]);
    });

    it.each([
        "env.HOSPEDA_ADMIN_URL! + '/billing/ghost'",
        "env['HOSPEDA_ADMIN_URL'] + '/billing/ghost'",
        "(env.HOSPEDA_ADMIN_URL as string) + '/billing/ghost'",
        "(adminUrl ?? '') + '/billing/ghost'",
        "(adminUrl) + '/billing/ghost'",
        "adminUrl.replace(/x$/, '') + '/billing/ghost'",
        "adminUrl.trim() + '/billing/ghost'",
        "String(adminUrl) + '/billing/ghost'",
        "adminUrl\n    + '/billing/ghost'"
    ])('fails on a sum whose base is wrapped: %s (R2-1)', (sum) => {
        const file = {
            path: 'apps/api/src/lib/links.ts',
            content: stripComments({ source: `send(${sum}, 'x');` })
        };
        expect(rule3Violations({ files: [file], mapScreens: MAP_SCREENS })).toHaveLength(1);
    });

    it.each([
        "send({ adminUrl: base + '/billing/ghost' });",
        "let adminUrl = base + '/billing/ghost';",
        "mail.adminUrl = base + '/billing/ghost';",
        "function f(adminUrl = base + '/billing/ghost') {}"
    ])('fails on a sum handed to an admin name: %s (R3-1)', (source) => {
        const file = { path: 'apps/api/src/lib/links.ts', content: stripComments({ source }) };
        expect(rule3Violations({ files: [file], mapScreens: MAP_SCREENS })).toHaveLength(1);
    });

    it.each([
        "send(adminUrl, webUrl + '/es/precios');",
        "send({ adminUrl: base, webUrl: site + '/es/precios' });",
        "f(adminUrl === base ? site + '/es/precios' : '');",
        "send(String(adminUrl), webUrl + '/es/precios');",
        "const url = adminUrl ? webUrl + '/es/precios' : '';",
        "if (adminUrl) return webUrl + '/es/precios';",
        "if (adminUrl) link = webUrl + '/es/precios';"
    ])('leaves a sum that belongs to another name alone: %s (R2-1)', (source) => {
        const file = { path: 'apps/api/src/lib/links.ts', content: stripComments({ source }) };
        expect(rule3Violations({ files: [file], mapScreens: MAP_SCREENS })).toEqual([]);
    });
});

describe('the CI rejects a retired address outside the panel (F6.1g / HOS-4179)', () => {
    const SURFACES = collectSurfaceNames([]);
    const retired = ['/dashboard', '/newsletter', '/account/data', '/access/users/$id/activity'];

    it('reads a web page address as another page, and a joined panel address as the panel', () => {
        const web = {
            path: 'apps/web/src/pages/acomodaciones.astro',
            content: "const link = '/dashboard';"
        };
        // Unambiguous prefix in the web with no panel join: not the panel's address.
        expect(
            rule4Violations({
                files: [web],
                kind: 'join',
                retiredPrefixes: retired,
                surfaceNames: SURFACES,
                historicDocs: []
            })
        ).toEqual([]);

        const joined = {
            path: 'apps/e2e/tests/admin/nav.spec.ts',
            content: 'await page.goto(`${ADMIN_URL}/dashboard`);'
        };
        const violations = rule4Violations({
            files: [joined],
            kind: 'join',
            retiredPrefixes: retired,
            surfaceNames: SURFACES,
            historicDocs: []
        });
        expect(violations).toHaveLength(1);
        expect(violations[0]).toMatchObject({ rule: 4, address: '/dashboard' });
    });

    it('fails on a web sum join and on a template slot join to a retired address', () => {
        const files = [
            {
                path: 'apps/web/src/lib/panel-link.ts',
                content: "const href = import.meta.env.VITE_ADMIN_URL + '/account/data';"
            },
            {
                path: 'apps/e2e/tests/admin/user.spec.ts',
                content: 'await page.goto(`${adminUrl}/access/users/${id}/activity`);'
            }
        ];
        const violations = rule4Violations({
            files,
            kind: 'join',
            retiredPrefixes: retired,
            surfaceNames: SURFACES,
            historicDocs: []
        });
        expect(violations).toHaveLength(2);
        expect(violations.map((violation) => violation.address)).toEqual([
            '/account/data',
            '/access/users/:param/activity'
        ]);
    });

    it('fails on a live guide that names a retired address and on a panel URL in prose', () => {
        const guide = {
            path: 'docs/runbooks/old.md',
            content: [
                'Abre `/dashboard` para revisarlo.',
                'O entra en https://admin.hospeda.com.ar/dashboard con tu cuenta.'
            ].join('\n')
        };
        const violations = rule4Violations({
            files: [guide],
            kind: 'guide',
            retiredPrefixes: ['/dashboard'],
            surfaceNames: SURFACES,
            historicDocs: []
        });
        expect(violations).toHaveLength(2);
    });

    it('counts an ambiguous prefix only in a panel guide or beside the panel base', () => {
        // `newsletter` is a web page and an API route folder as well.
        const surfaces = collectSurfaceNames([]);
        const ambiguous = new Set([...surfaces, 'newsletter']);
        const docs = {
            path: 'docs/guides/mail.md',
            content: 'Revisa `/newsletter` antes de enviar.'
        };
        const adminDocs = {
            path: 'apps/admin/docs/menu.md',
            content: 'Revisa `/newsletter` antes de enviar.'
        };
        const beside = { path: 'docs/guides/mail.md', content: 'Abre `${ADMIN_URL}/newsletter`.' };
        const args = {
            retiredPrefixes: ['/newsletter'],
            surfaceNames: ambiguous,
            historicDocs: []
        };
        expect(rule4Violations({ files: [docs], kind: 'guide', ...args })).toEqual([]);
        expect(rule4Violations({ files: [adminDocs], kind: 'panel-guide', ...args })).toHaveLength(
            1
        );
        expect(rule4Violations({ files: [beside], kind: 'guide', ...args })).toHaveLength(1);
    });

    it('waives a historic report while it has not expired, and fails it once it has', () => {
        const audit = {
            path: 'apps/admin/docs/route-audit.md',
            content: 'Ver `/access/users/:id/activity`.'
        };
        const args = {
            files: [audit],
            kind: 'panel-guide' as const,
            retiredPrefixes: RETIRED_PREFIXES,
            surfaceNames: SURFACES
        };
        const alive = {
            file: 'apps/admin/docs/route-audit.md',
            address: '/access/users/$id/activity',
            motive: 'historic audit',
            expiresAt: '2027-06-30'
        };
        expect(rule4Violations({ ...args, historicDocs: [alive] })).toEqual([]);
        const expired = { ...alive, expiresAt: '2026-01-01' };
        const violations = rule4Violations({
            ...args,
            historicDocs: [expired],
            today: '2026-06-01'
        });
        // The address counts again and the stale waiver itself fails the scan.
        expect(violations).toHaveLength(2);
        expect(violations.some((violation) => violation.reason.includes('expired'))).toBe(true);
    });

    it('rejects a historic-docs list with a malformed entry', () => {
        expect(() =>
            loadHistoricDocs(
                JSON.stringify({
                    entries: [{ file: 'x.md', address: '/a', motive: '', expiresAt: '2027-01-01' }]
                })
            )
        ).toThrow(/motive/);
        expect(() => loadHistoricDocs('{"entries": "no"}')).toThrow(/entries/);
        expect(() =>
            loadHistoricDocs(
                '{"entries": [{"file":"a","address":"/b","motive":"m","expiresAt":"not-a-date"}]}'
            )
        ).toThrow(/expiresAt/);
    });

    it('treats apps/admin/CLAUDE.md as a panel guide (H3)', () => {
        expect(guideKindOf('apps/admin/CLAUDE.md')).toBe('panel-guide');
        expect(guideKindOf('apps/admin/docs/menu.md')).toBe('panel-guide');
        expect(guideKindOf('docs/guides/mail.md')).toBe('guide');
        expect(guideKindOf('.claude/skills/x/SKILL.md')).toBe('guide');
    });

    it('reads only the first real segment of each surface (H3)', () => {
        const names = collectSurfaceNames(['apps/web/src/pages', 'apps/api/src/routes']);
        // A nested api folder is no route of its own: `ai-connection/protected/
        // access.ts` used to make `/access` ambiguous and silent the guard.
        expect(names.has('access')).toBe(false);
        expect(names.has('ai-connection')).toBe(true);
        // The locale folder is not a real segment either; its children are.
        expect(names.has('newsletter')).toBe(true);
        expect(names.has('partners')).toBe(true);
        // `alojamientos` lives only in the web, inside `[lang]`: without the descent it is lost (R2-3).
        expect(names.has('alojamientos')).toBe(true);
        expect(names.has('lang')).toBe(false);
    });

    it('fails on a panel address written with the localhost port, in docs and e2e (H3)', () => {
        const surfaces = collectSurfaceNames([]);
        const doc = {
            path: 'docs/guides/user.md',
            content: 'Mirá `http://localhost:3000/access/users/1/activity` en el panel.'
        };
        const docViolations = rule4Violations({
            files: [doc],
            kind: 'guide',
            retiredPrefixes: RETIRED_PREFIXES,
            surfaceNames: surfaces,
            historicDocs: []
        });
        expect(docViolations).toHaveLength(1);
        expect(docViolations[0]).toMatchObject({ rule: 4, address: '/access/users/1/activity' });

        const e2e = {
            path: 'apps/e2e/tests/admin/user.spec.ts',
            content: "await page.goto('http://localhost:3000/access/users/1/activity');"
        };
        const e2eViolations = rule4Violations({
            files: [e2e],
            kind: 'join',
            retiredPrefixes: RETIRED_PREFIXES,
            surfaceNames: surfaces,
            historicDocs: []
        });
        expect(e2eViolations).toHaveLength(1);
        expect(e2eViolations[0]).toMatchObject({ rule: 4, address: '/access/users/1/activity' });
    });

    it('reads a guide line by line, so a stray backtick hides nothing (M2)', () => {
        const guide = {
            path: 'docs/deployment/checklist.md',
            content: [
                'Ejecutá `pnpm deploy con la clave',
                'del paso anterior.',
                'Después abrí `/access/users/1/activity` y revisá la pestaña.'
            ].join('\n')
        };
        const violations = rule4Violations({
            files: [guide],
            kind: 'guide',
            retiredPrefixes: RETIRED_PREFIXES,
            surfaceNames: collectSurfaceNames([]),
            historicDocs: []
        });
        expect(violations).toHaveLength(1);
        expect(violations[0]).toMatchObject({ rule: 4, address: '/access/users/1/activity' });
    });
});
