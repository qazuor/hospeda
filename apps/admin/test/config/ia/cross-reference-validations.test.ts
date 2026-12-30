/**
 * Tests for the 7 cross-reference validations in AdminIAConfigSchema.superRefine() (T-018)
 *
 * For each of the 7 validations we:
 *   1. Assert that a fully-valid minimal config passes.
 *   2. Break exactly ONE thing and assert that safeParse fails with an issue at
 *      the expected path.
 *
 * Tests use a minimal config factory to keep each case self-contained.
 */

import { RoleEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { AdminIAConfigSchema as Schema } from '@/config/ia/schema';

// ──────────────────────────────────────────────────────────────────────────────
// Types
// ──────────────────────────────────────────────────────────────────────────────

type ConfigInput = z.input<typeof Schema>;

/** Fixture-only key: the schema accepts any role string, enabled or not. */
const DEFERRED_ROLE = 'DEFERRED_ROLE';

// ──────────────────────────────────────────────────────────────────────────────
// Minimal valid config factory
// ──────────────────────────────────────────────────────────────────────────────

/**
 * Returns a minimal but fully valid config typed explicitly as ConfigInput.
 *
 * Every field that the cross-reference validations check is present and
 * internally consistent so that each test can break exactly ONE thing.
 */
function makeValidConfig(): ConfigInput {
    return {
        sections: {
            sectionA: {
                id: 'sectionA',
                label: 'Sección A',
                icon: 'HomeIcon',
                route: '/section-a',
                sidebar: 'sidebarA'
            },
            sectionB: {
                id: 'sectionB',
                label: 'Sección B',
                icon: 'BookIcon',
                route: '/section-b',
                sidebar: null // no sidebar — valid
            }
        },
        sidebars: {
            sidebarA: {
                items: [
                    {
                        type: 'link' as const,
                        id: 'itemLink',
                        label: 'Enlace',
                        route: '/section-a/page'
                    },
                    {
                        type: 'group' as const,
                        id: 'itemGroup',
                        label: 'Grupo',
                        items: [
                            {
                                type: 'link' as const,
                                id: 'nestedLink',
                                label: 'Anidado',
                                route: '/section-a/nested'
                            }
                        ]
                    }
                ]
            }
        },
        dashboards: {
            mainDashboard: {
                widgets: [
                    {
                        id: 'widget1',
                        type: 'kpi' as const,
                        label: 'KPI'
                    }
                ]
            }
        },
        createActions: {
            createFoo: {
                id: 'createFoo',
                label: 'Crear Foo',
                route: '/foo/new'
            }
        },
        roles: {
            [RoleEnum.ADMIN]: {
                enabled: true,
                label: 'Admin',
                mainMenu: ['sectionA', 'sectionB'],
                dashboard: 'mainDashboard',
                topbar: {
                    showSearch: false,
                    showQuickCreate: ['createFoo'] as string[],
                    accountInMenu: true
                },
                mobile: {
                    bottomNav: ['sectionA', 'sectionB'] as string[],
                    fab: 'createFoo'
                },
                labelOverrides: {
                    'sidebarA.itemLink': 'Override'
                } as Record<string, string>
            },
            [DEFERRED_ROLE]: {
                enabled: false,
                label: 'Futuro'
            }
        },
        // SPEC-174 T-006: tours field is now required in AdminIAConfigSchema.
        // An empty record is valid — no tours = no cross-check violations.
        tours: {}
    };
}

// ──────────────────────────────────────────────────────────────────────────────
// Helper to get the ADMIN role from a mutable config
// ──────────────────────────────────────────────────────────────────────────────

function getAdmin(config: ConfigInput) {
    return config.roles[RoleEnum.ADMIN] as {
        enabled: boolean;
        label: string;
        mainMenu?: string[];
        dashboard?: string;
        topbar?: {
            showSearch: boolean;
            showQuickCreate: string[] | 'all' | null;
            accountInMenu: boolean;
        };
        mobile?: {
            bottomNav: string[] | null;
            fab: string | null;
        };
        labelOverrides?: Record<string, string>;
    };
}

// ──────────────────────────────────────────────────────────────────────────────
// Baseline — valid config must pass
// ──────────────────────────────────────────────────────────────────────────────

describe('AdminIAConfigSchema cross-reference validations (T-018)', () => {
    it('should accept a fully valid minimal config', () => {
        const result = Schema.safeParse(makeValidConfig());
        if (!result.success) {
            // Surface the actual issues to help debug test authoring
            throw new Error(
                `Expected valid config to pass, but got:\n${result.error.issues
                    .map((i) => `  ${i.path.join('.')}: ${i.message}`)
                    .join('\n')}`
            );
        }
        expect(result.success).toBe(true);
    });

    // ── §13.1 Sidebar refs ────────────────────────────────────────────────────

    describe('§13.1 sidebar refs', () => {
        it('should fail when a section.sidebar refers to a non-existent sidebar', () => {
            const config = makeValidConfig();
            // Break: sectionA.sidebar → 'nonExistentSidebar'
            (config.sections.sectionA as { sidebar: string | null }).sidebar = 'nonExistentSidebar';

            const result = Schema.safeParse(config);
            expect(result.success).toBe(false);
            const paths = result.error?.issues.map((i) => i.path.join('.')) ?? [];
            expect(paths).toContain('sections.sectionA.sidebar');
        });

        it('should accept sections with sidebar: null (no sidebar required)', () => {
            const config = makeValidConfig();
            (config.sections.sectionA as { sidebar: string | null }).sidebar = null;
            const result = Schema.safeParse(config);
            expect(result.success).toBe(true);
        });
    });

    // ── §13.2 Role mainMenu section refs ─────────────────────────────────────

    describe('§13.2 role mainMenu section refs', () => {
        it('should fail when mainMenu references a non-existent section', () => {
            const config = makeValidConfig();
            const admin = getAdmin(config);
            // Break: add a non-existent section to mainMenu at index 2
            admin.mainMenu = ['sectionA', 'sectionB', 'doesNotExist'];

            const result = Schema.safeParse(config);
            expect(result.success).toBe(false);
            const paths = result.error?.issues.map((i) => i.path.join('.')) ?? [];
            expect(paths).toContain(`roles.${RoleEnum.ADMIN}.mainMenu.2`);
        });

        it('should not validate mainMenu for disabled roles', () => {
            const config = makeValidConfig();
            // The deferred role is disabled — adding a bad mainMenu should not produce issues
            (config.roles[DEFERRED_ROLE] as { mainMenu?: string[] }).mainMenu = ['doesNotExist'];
            const result = Schema.safeParse(config);
            // The only issues (if any) should not be about sponsor's mainMenu
            const sponsorMainMenuIssues =
                result.error?.issues.filter((i) =>
                    i.path.join('.').includes(`${DEFERRED_ROLE}.mainMenu`)
                ) ?? [];
            expect(sponsorMainMenuIssues).toHaveLength(0);
        });
    });

    // ── §13.3 Role dashboard refs ─────────────────────────────────────────────

    describe('§13.3 role dashboard refs', () => {
        it('should fail when dashboard references a non-existent dashboard', () => {
            const config = makeValidConfig();
            const admin = getAdmin(config);
            admin.dashboard = 'ghostDashboard';

            const result = Schema.safeParse(config);
            expect(result.success).toBe(false);
            const paths = result.error?.issues.map((i) => i.path.join('.')) ?? [];
            expect(paths).toContain(`roles.${RoleEnum.ADMIN}.dashboard`);
        });
    });

    // ── §13.4 Create-action refs ──────────────────────────────────────────────

    describe('§13.4 create-action refs', () => {
        it('should fail when topbar.showQuickCreate lists a missing action', () => {
            const config = makeValidConfig();
            const admin = getAdmin(config);
            admin.topbar!.showQuickCreate = ['createFoo', 'noSuchAction'];

            const result = Schema.safeParse(config);
            expect(result.success).toBe(false);
            const paths = result.error?.issues.map((i) => i.path.join('.')) ?? [];
            expect(paths).toContain(`roles.${RoleEnum.ADMIN}.topbar.showQuickCreate.1`);
        });

        it('should fail when mobile.fab references a missing action', () => {
            const config = makeValidConfig();
            const admin = getAdmin(config);
            admin.mobile!.fab = 'noSuchFab';

            const result = Schema.safeParse(config);
            expect(result.success).toBe(false);
            const paths = result.error?.issues.map((i) => i.path.join('.')) ?? [];
            expect(paths).toContain(`roles.${RoleEnum.ADMIN}.mobile.fab`);
        });

        it('should accept showQuickCreate: "all" without checking create action IDs', () => {
            const config = makeValidConfig();
            const admin = getAdmin(config);
            admin.topbar!.showQuickCreate = 'all';
            const result = Schema.safeParse(config);
            expect(result.success).toBe(true);
        });

        it('should accept mobile.fab: null (no FAB)', () => {
            const config = makeValidConfig();
            const admin = getAdmin(config);
            admin.mobile!.fab = null;
            const result = Schema.safeParse(config);
            expect(result.success).toBe(true);
        });
    });

    // ── §13.5 mobile.bottomNav refs ──────────────────────────────────────────

    describe('§13.5 mobile.bottomNav refs', () => {
        it('should fail when bottomNav contains a section not in mainMenu', () => {
            const config = makeValidConfig();
            const admin = getAdmin(config);
            // sectionA and sectionB are in mainMenu; 'sectionC' is not
            admin.mainMenu = ['sectionA', 'sectionB'];
            admin.mobile!.bottomNav = ['sectionA', 'sectionC'];

            const result = Schema.safeParse(config);
            expect(result.success).toBe(false);
            const paths = result.error?.issues.map((i) => i.path.join('.')) ?? [];
            expect(paths).toContain(`roles.${RoleEnum.ADMIN}.mobile.bottomNav.1`);
        });

        it('should accept bottomNav: null (hamburger-only mobile nav)', () => {
            const config = makeValidConfig();
            const admin = getAdmin(config);
            admin.mobile!.bottomNav = null;
            const result = Schema.safeParse(config);
            expect(result.success).toBe(true);
        });
    });

    // ── §13.6 labelOverrides path resolution ─────────────────────────────────

    describe('§13.6 labelOverrides paths', () => {
        it('should fail when a labelOverride key uses a non-existent sidebar', () => {
            const config = makeValidConfig();
            const admin = getAdmin(config);
            admin.labelOverrides = {
                'ghostSidebar.someItem': 'X'
            };

            const result = Schema.safeParse(config);
            expect(result.success).toBe(false);
            const paths = result.error?.issues.map((i) => i.path.join('.')) ?? [];
            expect(paths).toContain(`roles.${RoleEnum.ADMIN}.labelOverrides.ghostSidebar.someItem`);
        });

        it('should fail when a labelOverride key uses an existing sidebar but missing item', () => {
            const config = makeValidConfig();
            const admin = getAdmin(config);
            admin.labelOverrides = {
                'sidebarA.nonExistentItem': 'X'
            };

            const result = Schema.safeParse(config);
            expect(result.success).toBe(false);
            const paths = result.error?.issues.map((i) => i.path.join('.')) ?? [];
            expect(paths).toContain(
                `roles.${RoleEnum.ADMIN}.labelOverrides.sidebarA.nonExistentItem`
            );
        });

        it('should fail when a labelOverride uses a section-format key that does not exist', () => {
            const config = makeValidConfig();
            const admin = getAdmin(config);
            admin.labelOverrides = {
                ghostSection: 'X'
            };

            const result = Schema.safeParse(config);
            expect(result.success).toBe(false);
            const paths = result.error?.issues.map((i) => i.path.join('.')) ?? [];
            expect(paths).toContain(`roles.${RoleEnum.ADMIN}.labelOverrides.ghostSection`);
        });

        it('should accept a valid sidebarId.itemId override', () => {
            const config = makeValidConfig();
            const admin = getAdmin(config);
            admin.labelOverrides = {
                'sidebarA.itemLink': 'Renombrado'
            };
            const result = Schema.safeParse(config);
            expect(result.success).toBe(true);
        });

        it('should accept a valid sidebarId.nestedItemId (group child) override', () => {
            const config = makeValidConfig();
            const admin = getAdmin(config);
            // 'nestedLink' is inside itemGroup inside sidebarA
            admin.labelOverrides = {
                'sidebarA.nestedLink': 'Anidado renombrado'
            };
            const result = Schema.safeParse(config);
            expect(result.success).toBe(true);
        });

        it('should accept a valid sectionId override', () => {
            const config = makeValidConfig();
            const admin = getAdmin(config);
            admin.labelOverrides = {
                sectionA: 'Mi sección'
            };
            const result = Schema.safeParse(config);
            expect(result.success).toBe(true);
        });

        it('should not validate labelOverrides for disabled roles', () => {
            const config = makeValidConfig();
            (
                config.roles[DEFERRED_ROLE] as {
                    labelOverrides?: Record<string, string>;
                }
            ).labelOverrides = { ghostPath: 'X' };
            const result = Schema.safeParse(config);
            const sponsorOverrideIssues =
                result.error?.issues.filter((i) =>
                    i.path.join('.').includes(`${DEFERRED_ROLE}.labelOverrides`)
                ) ?? [];
            expect(sponsorOverrideIssues).toHaveLength(0);
        });
    });

    // ── §13.8 Unique sidebar IDs ──────────────────────────────────────────────

    describe('§13.8 unique IDs within each sidebar', () => {
        it('should fail when two top-level items share the same id', () => {
            const config = makeValidConfig();
            config.sidebars.sidebarA!.items = [
                {
                    type: 'link' as const,
                    id: 'dupId',
                    label: 'A',
                    route: '/a'
                },
                {
                    type: 'link' as const,
                    id: 'dupId', // duplicate
                    label: 'B',
                    route: '/b'
                }
            ];

            const result = Schema.safeParse(config);
            expect(result.success).toBe(false);
            const paths = result.error?.issues.map((i) => i.path.join('.')) ?? [];
            expect(paths).toContain('sidebars.sidebarA');
        });

        it('should fail when a nested group item duplicates a top-level id', () => {
            const config = makeValidConfig();
            config.sidebars.sidebarA!.items = [
                {
                    type: 'link' as const,
                    id: 'uniqueTop',
                    label: 'Top',
                    route: '/top'
                },
                {
                    type: 'group' as const,
                    id: 'grp',
                    label: 'Grupo',
                    items: [
                        {
                            type: 'link' as const,
                            id: 'uniqueTop', // duplicate across levels
                            label: 'Nested',
                            route: '/nested'
                        }
                    ]
                }
            ];

            const result = Schema.safeParse(config);
            expect(result.success).toBe(false);
            const paths = result.error?.issues.map((i) => i.path.join('.')) ?? [];
            expect(paths).toContain('sidebars.sidebarA');
        });

        it('should accept sidebars where all item IDs are unique', () => {
            const config = makeValidConfig();
            // Default config already has unique IDs; just confirm
            const result = Schema.safeParse(config);
            expect(result.success).toBe(true);
        });
    });
});
