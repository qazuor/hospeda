/**
 * Tests for apps/admin/src/config/ia/dashboards.ts (T-004/SPEC-155)
 *
 * Verifies:
 * - All dashboard stubs parse against DashboardSchema.
 * - The 4 named source objects (AC-4) exist in the registry.
 * - The assembled superAdminDashboard (base + super-only section) has 9 widgets.
 * - ADMIN role resolves to adminBaseDashboard (7 cards).
 * - SUPER_ADMIN role resolves to superAdminDashboard (9 cards).
 * - superAdminOnlySection widgets all carry onMissing: 'hide' (AC-7).
 * - adminBaseDashboard contains NO cards H or I (AC-31).
 * - Stub widget IDs are unique within each dashboard.
 * - Every stub widget has non-empty es/en/pt labels.
 * - Real PermissionEnum keys where permission gates are used.
 *
 * Merged from apps/admin/src/config/ia/__tests__/dashboards.config.test.ts (HOS-2864):
 * CI validation test for dashboard configs — T-033 (SPEC-155)
 *
 * Asserts:
 *   1. All 4 dashboard objects (hostDashboard, editorDashboard, adminBaseDashboard,
 *      superAdminOnlySection) pass the SPEC-154 DashboardSchema Zod validation.
 *   2. Card counts match the agreed per-role definitions in 03c:
 *      HOST=7, EDITOR=8, adminBase=7, superSection=2.
 *   3. Every data widget whose `config.source` is set uses a source ID that
 *      exists in the registered resolver contract — catching typos before runtime.
 *   4. superAdminDashboard is correctly assembled as base (7) + super-only (2) = 9.
 *   5. Every widget in superAdminOnlySection carries `onMissing: 'hide'`.
 *
 * Strategy:
 *   - Import dashboards.ts directly (pure config, no side effects).
 *   - Import the DashboardSchema from schema.ts for Zod validation.
 *   - Define the KNOWN_SOURCE_IDS set inline from the resolver contract files
 *     (host.ts T-018, editor.ts T-019, admin.ts T-020, super.ts T-021,
 *     dashboard-sources.ts T-017 built-ins). This avoids importing the resolver
 *     files themselves (they call fetchApi at module scope, which requires mocks).
 *
 * @see apps/admin/src/config/ia/dashboards.ts         — subject under test
 * @see apps/admin/src/lib/dashboard-sources/host.ts   — HOST source IDs
 * @see apps/admin/src/lib/dashboard-sources/editor.ts — EDITOR source IDs
 * @see apps/admin/src/lib/dashboard-sources/admin.ts  — ADMIN source IDs
 * @see apps/admin/src/lib/dashboard-sources/super.ts  — SUPER source IDs
 * @see apps/admin/src/lib/dashboard-sources.ts        — T-017 built-in IDs
 * @see SPEC-155 T-033
 */

import { PermissionEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { dashboards, superAdminOnlySection } from '@/config/ia/dashboards';
import { DashboardSchema, WidgetSchema } from '@/config/ia/schema';

// ---------------------------------------------------------------------------
// Source object IDs — AC-4
// ---------------------------------------------------------------------------

const SOURCE_DASHBOARD_IDS = [
    'hostDashboard',
    'editorDashboard',
    'adminBaseDashboard',
    'superAdminOnlySection'
] as const;

// Widget IDs that belong exclusively to the SUPER_ADMIN-only section (cards H+I)
const SUPER_ONLY_WIDGET_IDS = new Set(['super-card-h', 'super-card-i']);

// ---------------------------------------------------------------------------
// Registry shape
// ---------------------------------------------------------------------------

describe('dashboards registry', () => {
    it('should contain the 4 named source objects (AC-4)', () => {
        const keys = Object.keys(dashboards);
        for (const id of SOURCE_DASHBOARD_IDS) {
            expect(keys, `missing source object: '${id}'`).toContain(id);
        }
    });

    it('should contain superAdminDashboard as the assembled role-facing entry', () => {
        expect(Object.keys(dashboards)).toContain('superAdminDashboard');
    });

    it('should contain exactly 5 entries (4 source + 1 assembled)', () => {
        expect(Object.keys(dashboards)).toHaveLength(5);
    });
});

// ---------------------------------------------------------------------------
// Schema validation — all entries parse cleanly
// ---------------------------------------------------------------------------

describe('schema validation', () => {
    it('should parse all dashboard registry entries against DashboardSchema', () => {
        for (const [key, dashboard] of Object.entries(dashboards)) {
            const result = DashboardSchema.safeParse(dashboard);
            expect(
                result.success,
                `dashboards['${key}'] failed schema: ${JSON.stringify(result.error?.issues)}`
            ).toBe(true);
        }
    });

    it('superAdminOnlySection named export should also parse cleanly', () => {
        const result = DashboardSchema.safeParse(superAdminOnlySection);
        expect(
            result.success,
            `superAdminOnlySection export failed schema: ${JSON.stringify(result.error?.issues)}`
        ).toBe(true);
    });
});

// ---------------------------------------------------------------------------
// Card counts — AC-4
// ---------------------------------------------------------------------------

describe('card counts (AC-4)', () => {
    /**
     * hostDashboard grew from 7 to 10 widgets through SPEC-155 additions
     * (commits c94502f99 → 06b73c15c), then to 11 with the shared 'whats-new'
     * widget added by SPEC-175 T-017, then to 12 with host-card-g-views added
     * by SPEC-197 T-013, then back to 11 with the billing card B removed by
     * HOS-1416.
     */
    it('hostDashboard should have exactly 11 stub widgets', () => {
        expect(dashboards.hostDashboard?.widgets).toHaveLength(11);
    });

    /**
     * editorDashboard grew from 8 to 11 widgets through SPEC-155 additions
     * and the live recent-comments card (commit 06b73c15c), then to 12 with
     * the shared 'whats-new' widget added by SPEC-175 T-017, then to 14 with
     * editor-card-e-views + editor-card-f-views added by SPEC-197 T-014.
     */
    it('editorDashboard should have exactly 14 stub widgets', () => {
        expect(dashboards.editorDashboard?.widgets).toHaveLength(14);
    });

    it('adminBaseDashboard should have exactly 9 stub widgets (cards A–G + admin-card-views + whats-new)', () => {
        expect(dashboards.adminBaseDashboard?.widgets).toHaveLength(9);
    });

    it('superAdminOnlySection should have exactly 1 stub widget (card H; billing card I removed by HOS-1416)', () => {
        expect(dashboards.superAdminOnlySection?.widgets).toHaveLength(1);
    });

    it('superAdminDashboard should have exactly 10 stub widgets (base 9 + super-only 1)', () => {
        expect(dashboards.superAdminDashboard?.widgets).toHaveLength(10);
    });
});

// ---------------------------------------------------------------------------
// ADMIN / SUPER_ADMIN role wiring — AC-8
// ---------------------------------------------------------------------------

describe('role wiring (AC-8)', () => {
    it('adminBaseDashboard has 9 widgets — ADMIN resolves to 9 cards (7 original + admin-card-views + whats-new)', () => {
        // AC-8: ADMIN role → adminBaseDashboard (7 cards + 1 admin-card-views + 1 whats-new = 9, SPEC-197 T-015)
        const base = dashboards.adminBaseDashboard;
        expect(base?.widgets).toHaveLength(9);
    });

    it('superAdminDashboard has 10 widgets — SUPER_ADMIN resolves to base + section (10 cards)', () => {
        // AC-8: SUPER_ADMIN role → superAdminDashboard (adminBaseDashboard 9 + superAdminOnlySection 1 = 10; SPEC-197 T-015, card I removed by HOS-1416)
        const assembled = dashboards.superAdminDashboard;
        expect(assembled?.widgets).toHaveLength(10);
    });

    it('superAdminDashboard widgets include all adminBaseDashboard widget IDs', () => {
        // Spread construction: assembled dashboard inherits every base widget.
        const baseIds = new Set((dashboards.adminBaseDashboard?.widgets ?? []).map((w) => w.id));
        const assembledIds = new Set(
            (dashboards.superAdminDashboard?.widgets ?? []).map((w) => w.id)
        );
        for (const id of baseIds) {
            expect(
                assembledIds.has(id),
                `base widget '${id}' missing from superAdminDashboard`
            ).toBe(true);
        }
    });

    it('superAdminDashboard widgets include all superAdminOnlySection widget IDs', () => {
        const sectionIds = new Set(
            (dashboards.superAdminOnlySection?.widgets ?? []).map((w) => w.id)
        );
        const assembledIds = new Set(
            (dashboards.superAdminDashboard?.widgets ?? []).map((w) => w.id)
        );
        for (const id of sectionIds) {
            expect(
                assembledIds.has(id),
                `super-only widget '${id}' missing from superAdminDashboard`
            ).toBe(true);
        }
    });
});

// ---------------------------------------------------------------------------
// SUPER_ADMIN-only gating — AC-7, AC-31
// ---------------------------------------------------------------------------

describe('SUPER_ADMIN-only gating (AC-7, AC-31)', () => {
    it('[AC-7] every widget in superAdminOnlySection should have onMissing: "hide"', () => {
        for (const widget of dashboards.superAdminOnlySection?.widgets ?? []) {
            expect(
                widget.onMissing,
                `superAdminOnlySection widget '${widget.id}' missing onMissing:'hide'`
            ).toBe('hide');
        }
    });

    it('[AC-31] adminBaseDashboard should NOT contain cards H or I widget IDs', () => {
        // ADMIN never receives H/I because they are absent from adminBaseDashboard.
        const baseIds = (dashboards.adminBaseDashboard?.widgets ?? []).map((w) => w.id);
        for (const superOnlyId of SUPER_ONLY_WIDGET_IDS) {
            expect(
                baseIds,
                `adminBaseDashboard must not contain SUPER-only widget '${superOnlyId}'`
            ).not.toContain(superOnlyId);
        }
    });

    it('superAdminDashboard base widgets (A-G) should NOT have onMissing: "hide"', () => {
        // Base widgets should be visible to SUPER_ADMIN unconditionally.
        const baseIds = new Set((dashboards.adminBaseDashboard?.widgets ?? []).map((w) => w.id));
        for (const widget of dashboards.superAdminDashboard?.widgets ?? []) {
            if (baseIds.has(widget.id)) {
                expect(
                    widget.onMissing,
                    `base widget '${widget.id}' should not be hidden`
                ).not.toBe('hide');
            }
        }
    });

    it('[AC-7] superAdminDashboard super-only widgets (H-I) should have onMissing: "hide"', () => {
        for (const widget of dashboards.superAdminDashboard?.widgets ?? []) {
            if (SUPER_ONLY_WIDGET_IDS.has(widget.id)) {
                expect(
                    widget.onMissing,
                    `super-only widget '${widget.id}' in superAdminDashboard should have onMissing:'hide'`
                ).toBe('hide');
            }
        }
    });

    it('superAdminOnlySection named export should be identical to dashboards.superAdminOnlySection', () => {
        // Belt-and-suspenders: named export and registry entry must be the same object.
        expect(superAdminOnlySection).toBe(dashboards.superAdminOnlySection);
    });
});

// ---------------------------------------------------------------------------
// Widget integrity — all dashboards
// ---------------------------------------------------------------------------

describe('widget integrity', () => {
    it('should have unique widget IDs within each dashboard', () => {
        for (const [key, dashboard] of Object.entries(dashboards)) {
            const ids = (dashboard.widgets ?? []).map((w) => w.id);
            const unique = new Set(ids);
            expect(
                unique.size,
                `dashboards['${key}'] has duplicate widget IDs: ${ids.filter((id, i) => ids.indexOf(id) !== i).join(', ')}`
            ).toBe(ids.length);
        }
    });

    it('should have non-empty es/en/pt labels on every widget', () => {
        for (const [key, dashboard] of Object.entries(dashboards)) {
            for (const widget of dashboard.widgets ?? []) {
                expect(
                    widget.label.es,
                    `dashboards['${key}'].${widget.id} missing es label`
                ).toBeTruthy();
                expect(
                    widget.label.en,
                    `dashboards['${key}'].${widget.id} missing en label`
                ).toBeTruthy();
                expect(
                    widget.label.pt,
                    `dashboards['${key}'].${widget.id} missing pt label`
                ).toBeTruthy();
            }
        }
    });

    it('should only use real PermissionEnum keys in widget permission gates', () => {
        const validPermKeys = new Set<string>(Object.keys(PermissionEnum));
        for (const [key, dashboard] of Object.entries(dashboards)) {
            for (const widget of dashboard.widgets ?? []) {
                if (widget.permissions) {
                    for (const perm of widget.permissions) {
                        expect(
                            validPermKeys.has(perm),
                            `dashboards['${key}'] widget '${widget.id}' uses unknown permission '${perm}'`
                        ).toBe(true);
                    }
                }
            }
        }
    });

    it('should have at least 1 widget in every dashboard (schema constraint)', () => {
        for (const [key, dashboard] of Object.entries(dashboards)) {
            expect(
                (dashboard.widgets ?? []).length,
                `dashboards['${key}'] has no widgets`
            ).toBeGreaterThanOrEqual(1);
        }
    });
});

// ---------------------------------------------------------------------------
// Scope expectations per dashboard
// ---------------------------------------------------------------------------

describe('widget scope expectations', () => {
    it('hostDashboard widgets should all have scope "own" (HOST-scoped, except whats-new)', () => {
        // SPEC-175 T-017: the 'whats-new' widget uses scope 'all' because the
        // GET endpoint is session-scoped (server filters by authenticated user),
        // not owner-scoped. Excluding it here is the correct behaviour.
        for (const widget of dashboards.hostDashboard?.widgets ?? []) {
            if (widget.id === 'whats-new') continue;
            expect(
                widget.scope,
                `hostDashboard widget '${widget.id}' should have scope 'own'`
            ).toBe('own');
        }
    });

    it('editorDashboard widgets should all have scope "all"', () => {
        for (const widget of dashboards.editorDashboard?.widgets ?? []) {
            expect(
                widget.scope,
                `editorDashboard widget '${widget.id}' should have scope 'all'`
            ).toBe('all');
        }
    });

    it('adminBaseDashboard widgets should all have scope "all"', () => {
        for (const widget of dashboards.adminBaseDashboard?.widgets ?? []) {
            expect(
                widget.scope,
                `adminBaseDashboard widget '${widget.id}' should have scope 'all'`
            ).toBe('all');
        }
    });

    it('superAdminOnlySection widgets should all have scope "all"', () => {
        for (const widget of dashboards.superAdminOnlySection?.widgets ?? []) {
            expect(
                widget.scope,
                `superAdminOnlySection widget '${widget.id}' should have scope 'all'`
            ).toBe('all');
        }
    });
});

// ============================================================================
// SOURCE ID CONTRACT
// All registered resolver source IDs from T-017..T-021. Maintained here as a
// compile-time constant so the test catches any typo in dashboards.ts without
// needing to load the actual resolver files (which call fetchApi at module scope).
// ============================================================================

/**
 * Complete set of source IDs registered by the resolver contract
 * (T-017 built-ins + T-018 HOST + T-019 EDITOR + T-020 ADMIN + T-021 SUPER).
 *
 * Update this set whenever a new source is added to any resolver file.
 */
const KNOWN_SOURCE_IDS = new Set<string>([
    // T-017 built-ins (dashboard-sources.ts)
    'admin.entities.counts',
    'admin.users.stats',

    // T-018 HOST (host.ts)
    'host.accommodations.count',
    'host.accommodations.drafts',
    'host.accommodations.entities',
    'host.billing.plan',
    'host.conversations.pending',
    'host.profile.current',
    'host.reviews.latest',
    'host.stats.favorites',
    'host.stats.response-rate',
    'host.stats.ratings',
    'host.stats.conversations-monthly',
    'host.stats.market-comparison',
    'host.suggestions.list',

    // T-019 EDITOR (editor.ts)
    'editor.posts.published-this-month',
    'editor.posts.drafts',
    'editor.events.upcoming',
    'editor.newsletter.subscribers',
    'editor.newsletter.campaigns',
    'editor.posts.stats',
    'editor.events.stats',
    'editor.posts.latest',
    'editor.shortcuts',
    'editor.content.health.posts',
    'editor.content.health.events',
    // SPEC-165 T-016: recent-comments feed card (editor-card-h, type='feed')
    'editor.comments.recent',

    // T-020 ADMIN (admin.ts)
    'admin.accommodations.latest',
    'admin.editorial.summary',
    'admin.crons.list',
    'admin.system.health',
    'admin.moderation.pending',

    // SPEC-197 T-013: HOST views widget (host.ts)
    'host.stats.views',

    // SPEC-197 T-014: EDITOR views widgets (editor.ts)
    'editor.posts.views',
    'editor.events.views',

    // SPEC-197 T-015: ADMIN views summary card (admin.ts)
    'admin.views.summary',

    // SPEC-175 T-016: shared What's New recent source (dashboard-sources/whats-new.ts)
    'whats-new.recent'
]);

/**
 * Collects all `source` and `companionSource` string IDs from a widget config.
 * Does NOT recurse into arrays — the config schema keeps things flat in V1.
 *
 * @param config - Widget config object (may be undefined).
 * @returns Array of source ID strings found in the config.
 */
function collectSourceIds(config: Record<string, unknown> | undefined): readonly string[] {
    if (!config) return [];

    const ids: string[] = [];

    if (typeof config.source === 'string') {
        ids.push(config.source);
    }
    if (typeof config.companionSource === 'string') {
        ids.push(config.companionSource);
    }
    if (Array.isArray(config.companionSources)) {
        for (const s of config.companionSources) {
            if (typeof s === 'string') ids.push(s);
        }
    }

    return ids;
}

// ============================================================================
// TESTS
// ============================================================================

describe('Dashboard configs (SPEC-155 T-033)', () => {
    // ── 1. Zod schema validation ──────────────────────────────────────────────

    describe('DashboardSchema validation', () => {
        it('hostDashboard passes DashboardSchema', () => {
            const result = DashboardSchema.safeParse(dashboards.hostDashboard);
            expect(result.success, result.success ? '' : JSON.stringify(result.error.issues)).toBe(
                true
            );
        });

        it('editorDashboard passes DashboardSchema', () => {
            const result = DashboardSchema.safeParse(dashboards.editorDashboard);
            expect(result.success, result.success ? '' : JSON.stringify(result.error.issues)).toBe(
                true
            );
        });

        it('adminBaseDashboard passes DashboardSchema', () => {
            const result = DashboardSchema.safeParse(dashboards.adminBaseDashboard);
            expect(result.success, result.success ? '' : JSON.stringify(result.error.issues)).toBe(
                true
            );
        });

        it('superAdminOnlySection passes DashboardSchema', () => {
            const result = DashboardSchema.safeParse(superAdminOnlySection);
            expect(result.success, result.success ? '' : JSON.stringify(result.error.issues)).toBe(
                true
            );
        });

        it('superAdminDashboard passes DashboardSchema', () => {
            const result = DashboardSchema.safeParse(dashboards.superAdminDashboard);
            expect(result.success, result.success ? '' : JSON.stringify(result.error.issues)).toBe(
                true
            );
        });
    });

    // ── 2. Card counts ────────────────────────────────────────────────────────

    describe('Card counts', () => {
        // SPEC-175 T-017: +1 'whats-new' widget on all four role dashboards.
        it('hostDashboard has exactly 11 widgets (10 original + 1 whats-new + 1 host-card-g-views - 1 billing card B removed by HOS-1416)', () => {
            expect(dashboards.hostDashboard.widgets).toHaveLength(11);
        });

        it('editorDashboard has exactly 14 widgets (11 original + 1 whats-new + 2 views widgets)', () => {
            expect(dashboards.editorDashboard.widgets).toHaveLength(14);
        });

        it('adminBaseDashboard has exactly 9 widgets (7 original + 1 admin-card-views + 1 whats-new)', () => {
            expect(dashboards.adminBaseDashboard.widgets).toHaveLength(9);
        });

        it('superAdminOnlySection has exactly 1 widget (billing card I removed by HOS-1416)', () => {
            expect(superAdminOnlySection.widgets).toHaveLength(1);
        });

        it('superAdminDashboard has exactly 10 widgets (8 base + 1 super-only + 1 whats-new)', () => {
            expect(dashboards.superAdminDashboard.widgets).toHaveLength(10);
        });
    });

    // ── 3. Source ID contract ─────────────────────────────────────────────────

    describe('Source ID contract (no typos)', () => {
        it('all hostDashboard widget sources are in the contract', () => {
            const unknownSources: string[] = [];
            for (const widget of dashboards.hostDashboard.widgets) {
                for (const id of collectSourceIds(
                    widget.config as Record<string, unknown> | undefined
                )) {
                    if (!KNOWN_SOURCE_IDS.has(id)) {
                        unknownSources.push(`widget '${widget.id}': source '${id}'`);
                    }
                }
            }
            expect(unknownSources, `Unknown sources: ${unknownSources.join(', ')}`).toHaveLength(0);
        });

        it('all editorDashboard widget sources are in the contract', () => {
            const unknownSources: string[] = [];
            for (const widget of dashboards.editorDashboard.widgets) {
                for (const id of collectSourceIds(
                    widget.config as Record<string, unknown> | undefined
                )) {
                    if (!KNOWN_SOURCE_IDS.has(id)) {
                        unknownSources.push(`widget '${widget.id}': source '${id}'`);
                    }
                }
            }
            expect(unknownSources, `Unknown sources: ${unknownSources.join(', ')}`).toHaveLength(0);
        });

        it('all adminBaseDashboard widget sources are in the contract', () => {
            const unknownSources: string[] = [];
            for (const widget of dashboards.adminBaseDashboard.widgets) {
                for (const id of collectSourceIds(
                    widget.config as Record<string, unknown> | undefined
                )) {
                    if (!KNOWN_SOURCE_IDS.has(id)) {
                        unknownSources.push(`widget '${widget.id}': source '${id}'`);
                    }
                }
            }
            expect(unknownSources, `Unknown sources: ${unknownSources.join(', ')}`).toHaveLength(0);
        });

        it('all superAdminOnlySection widget sources are in the contract', () => {
            const unknownSources: string[] = [];
            for (const widget of superAdminOnlySection.widgets) {
                for (const id of collectSourceIds(
                    widget.config as Record<string, unknown> | undefined
                )) {
                    if (!KNOWN_SOURCE_IDS.has(id)) {
                        unknownSources.push(`widget '${widget.id}': source '${id}'`);
                    }
                }
            }
            expect(unknownSources, `Unknown sources: ${unknownSources.join(', ')}`).toHaveLength(0);
        });
    });

    // ── 4. superAdminOnlySection gating ──────────────────────────────────────

    describe('superAdminOnlySection gating', () => {
        it('every widget in superAdminOnlySection carries onMissing: hide', () => {
            for (const widget of superAdminOnlySection.widgets) {
                expect(widget.onMissing, `Widget '${widget.id}' missing onMissing: 'hide'`).toBe(
                    'hide'
                );
            }
        });

        it('superAdminDashboard widgets A–G + views-card come from adminBaseDashboard (excluding whats-new)', () => {
            // adminBaseDashboard now includes the whats-new widget at the end.
            // Slice to 8 to get the original base widgets (A–G + admin-card-views) before whats-new.
            const baseIds = dashboards.adminBaseDashboard.widgets.slice(0, 8).map((w) => w.id);
            const superIds = dashboards.superAdminDashboard.widgets.slice(0, 8).map((w) => w.id);
            expect(superIds).toEqual(baseIds);
        });

        it('superAdminDashboard card H comes from superAdminOnlySection (ids match)', () => {
            const sectionIds = superAdminOnlySection.widgets.map((w) => w.id);
            // superAdminDashboard = adminBaseDashboard (A–G + views-card + whats-new) ++ superAdminOnlySection,
            // so the super-only section occupies the LAST position (t039 spread invariant).
            // (HOS-1416: card I was removed, leaving only card H.)
            const superIds = dashboards.superAdminDashboard.widgets.slice(-1).map((w) => w.id);
            expect(superIds).toEqual(sectionIds);
        });

        it('superAdminDashboard includes whats-new right after the A–G + views-card base (position 8)', () => {
            // Concatenation invariant: [A–G, admin-card-views, whats-new] ++ [H, I].
            const widget = dashboards.superAdminDashboard.widgets.at(8);
            expect(widget?.id).toBe('whats-new');
        });
    });

    // ── 5. Widget ID uniqueness within each dashboard ─────────────────────────

    describe('Widget ID uniqueness', () => {
        const dashboardsToCheck = [
            ['hostDashboard', dashboards.hostDashboard],
            ['editorDashboard', dashboards.editorDashboard],
            ['adminBaseDashboard', dashboards.adminBaseDashboard],
            ['superAdminOnlySection', superAdminOnlySection],
            ['superAdminDashboard', dashboards.superAdminDashboard]
        ] as const;

        for (const [name, dashboard] of dashboardsToCheck) {
            it(`${name} has no duplicate widget IDs`, () => {
                const ids = dashboard.widgets.map((w) => w.id);
                const unique = new Set(ids);
                expect(unique.size, `Duplicate IDs found: ${ids.join(', ')}`).toBe(ids.length);
            });
        }
    });

    // ── 6. Scope correctness ──────────────────────────────────────────────────

    describe('Scope correctness', () => {
        it('all hostDashboard widgets (except shared cross-role ones) use scope: own', () => {
            // The 'whats-new' widget uses scope: 'all' because the backend filters
            // by the authenticated session, not by owner — this is the correct scope
            // for a shared content widget (SPEC-175 T-017 decision).
            const CROSS_ROLE_WIDGET_IDS = new Set(['whats-new']);
            for (const widget of dashboards.hostDashboard.widgets) {
                if (CROSS_ROLE_WIDGET_IDS.has(widget.id)) continue;
                expect(widget.scope, `Widget '${widget.id}' has wrong scope`).toBe('own');
            }
        });

        it('all editorDashboard widgets use scope: all', () => {
            for (const widget of dashboards.editorDashboard.widgets) {
                expect(widget.scope, `Widget '${widget.id}' has wrong scope`).toBe('all');
            }
        });

        it('all adminBaseDashboard widgets use scope: all', () => {
            for (const widget of dashboards.adminBaseDashboard.widgets) {
                expect(widget.scope, `Widget '${widget.id}' has wrong scope`).toBe('all');
            }
        });

        it('all superAdminOnlySection widgets use scope: all', () => {
            for (const widget of superAdminOnlySection.widgets) {
                expect(widget.scope, `Widget '${widget.id}' has wrong scope`).toBe('all');
            }
        });
    });

    // ── 7. Registry completeness ──────────────────────────────────────────────

    describe('Registry export completeness', () => {
        it('dashboards registry contains hostDashboard', () => {
            expect(dashboards).toHaveProperty('hostDashboard');
        });

        it('dashboards registry contains editorDashboard', () => {
            expect(dashboards).toHaveProperty('editorDashboard');
        });

        it('dashboards registry contains adminBaseDashboard', () => {
            expect(dashboards).toHaveProperty('adminBaseDashboard');
        });

        it('dashboards registry contains superAdminOnlySection', () => {
            expect(dashboards).toHaveProperty('superAdminOnlySection');
        });

        it('dashboards registry contains superAdminDashboard', () => {
            expect(dashboards).toHaveProperty('superAdminDashboard');
        });
    });

    // ── 8. status type integration ────────────────────────────────────────────

    describe('status widget type integration', () => {
        it('WidgetSchema accepts type="status"', () => {
            const result = WidgetSchema.safeParse({
                id: 'test-status',
                type: 'status',
                label: { es: 'Estado', en: 'Status', pt: 'Estado' },
                scope: 'all'
            });
            expect(result.success, result.success ? '' : JSON.stringify(result.error?.issues)).toBe(
                true
            );
        });

        it('admin-card-e uses type="status" and source="admin.system.health"', () => {
            const cardE = dashboards.adminBaseDashboard.widgets.find(
                (w) => w.id === 'admin-card-e'
            );
            expect(cardE).toBeDefined();
            expect(cardE?.type).toBe('status');
            expect(cardE?.config?.source).toBe('admin.system.health');
        });

        it('admin-card-e variantMap covers up/degraded/down', () => {
            const cardE = dashboards.adminBaseDashboard.widgets.find(
                (w) => w.id === 'admin-card-e'
            );
            const variantMap = cardE?.config?.variantMap as Record<string, string> | undefined;
            expect(variantMap).toBeDefined();
            expect(variantMap?.up).toBe('success');
            expect(variantMap?.degraded).toBe('warning');
            expect(variantMap?.down).toBe('destructive');
        });

        it('host-card-b (billing "Mi plan") is gone from the HOST dashboard (HOS-1416)', () => {
            const cardB = dashboards.hostDashboard.widgets.find((w) => w.id === 'host-card-b');
            expect(cardB).toBeUndefined();
        });

        it('no live-source card in any dashboard uses a deferred type', () => {
            // A "live-source card" is one with config.source set and no config.deferred=true.
            // Deferred types are those NOT in the live set: callout, shortcut, map, calendar.
            // Note: 'feed' is a LIVE type since SPEC-165 T-016 (dispatches to CommentsFeedCard).
            const deferredTypes = new Set(['callout', 'shortcut', 'map', 'calendar']);
            const allDashboards = [
                dashboards.hostDashboard,
                dashboards.editorDashboard,
                dashboards.adminBaseDashboard,
                superAdminOnlySection
            ];
            const violations: string[] = [];
            for (const dashboard of allDashboards) {
                for (const widget of dashboard.widgets) {
                    const config = widget.config as Record<string, unknown> | undefined;
                    const hasLiveSource = typeof config?.source === 'string';
                    const isDeferred = config?.deferred === true;
                    if (hasLiveSource && !isDeferred && deferredTypes.has(widget.type)) {
                        violations.push(
                            `widget '${widget.id}' (type='${widget.type}') has live source '${config?.source}' but routes to DeferredWidget`
                        );
                    }
                }
            }
            expect(violations, violations.join(', ')).toHaveLength(0);
        });
    });

    // ── 9. What's New widget (SPEC-175 T-017) ─────────────────────────────────

    describe("What's New widget (SPEC-175 T-017)", () => {
        /**
         * Returns the 'whats-new' widget from a dashboard, or undefined.
         */
        function findWnWidget(widgets: ReadonlyArray<{ id: string; [k: string]: unknown }>) {
            return widgets.find((w) => w.id === 'whats-new');
        }

        it("'whats-new' widget is present in hostDashboard", () => {
            expect(findWnWidget(dashboards.hostDashboard.widgets)).toBeDefined();
        });

        it("'whats-new' widget is present in editorDashboard", () => {
            expect(findWnWidget(dashboards.editorDashboard.widgets)).toBeDefined();
        });

        it("'whats-new' widget is present in adminBaseDashboard", () => {
            expect(findWnWidget(dashboards.adminBaseDashboard.widgets)).toBeDefined();
        });

        it("'whats-new' widget is present in superAdminDashboard", () => {
            expect(findWnWidget(dashboards.superAdminDashboard.widgets)).toBeDefined();
        });

        it("'whats-new' widget has type 'list'", () => {
            const widget = findWnWidget(dashboards.hostDashboard.widgets);
            expect(widget?.type).toBe('list');
        });

        it("'whats-new' widget has source 'whats-new.recent'", () => {
            const widget = findWnWidget(dashboards.hostDashboard.widgets);
            const config = widget?.config as Record<string, unknown> | undefined;
            expect(config?.source).toBe('whats-new.recent');
        });

        it("'whats-new' widget has maxItems: 4", () => {
            const widget = findWnWidget(dashboards.hostDashboard.widgets);
            const config = widget?.config as Record<string, unknown> | undefined;
            expect(config?.maxItems).toBe(4);
        });

        it("'whats-new' widget has accent: 'sky'", () => {
            const widget = findWnWidget(dashboards.hostDashboard.widgets);
            const config = widget?.config as Record<string, unknown> | undefined;
            expect(config?.accent).toBe('sky');
        });

        it("'whats-new' widget has gridSpan: { cols: 2 }", () => {
            const widget = findWnWidget(dashboards.hostDashboard.widgets);
            expect(widget?.gridSpan).toEqual({ cols: 2 });
        });

        it("'whats-new' widget labels include all three locales", () => {
            const widget = findWnWidget(dashboards.hostDashboard.widgets);
            const label = widget?.label as { es: string; en: string; pt: string } | undefined;
            expect(label?.es).toBe('Últimas novedades');
            expect(label?.en).toBe("What's New");
            expect(label?.pt).toBe('Novidades');
        });

        it("'whats-new' widget footerLink carries 'whats-new-panel' action", () => {
            const widget = findWnWidget(dashboards.hostDashboard.widgets);
            const config = widget?.config as Record<string, unknown> | undefined;
            const footerLink = config?.footerLink as { action: string } | undefined;
            expect(footerLink?.action).toBe('whats-new-panel');
        });

        it("'whats-new' widget is the same object across all four dashboards (shared ref)", () => {
            // The widget is defined once as `whatsNewWidget` and spread into all
            // four dashboards — this test confirms the id is consistent.
            const roleIds = [
                'hostDashboard',
                'editorDashboard',
                'adminBaseDashboard',
                'superAdminDashboard'
            ] as const;
            const wnWidgets = roleIds.map((key) =>
                dashboards[key]?.widgets.find((w) => w.id === 'whats-new')
            );
            for (const w of wnWidgets) {
                expect(w?.id).toBe('whats-new');
                expect((w?.config as Record<string, unknown> | undefined)?.source).toBe(
                    'whats-new.recent'
                );
            }
        });
    });
});
