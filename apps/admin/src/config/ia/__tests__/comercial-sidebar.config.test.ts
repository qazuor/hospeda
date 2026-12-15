/**
 * IA config tests for comercialSidebar (SPEC-164 T-005 / AC-6 / AC-7 / AC-18)
 *
 * Asserts:
 *   1. Every group item in comercialSidebar carries `onMissing: 'hide'` — so an
 *      ADMIN who navigates directly to a /billing/* URL sees an empty sidebar,
 *      not a greyed-out one (AC-6).
 *   2. Every link item in comercialSidebar (both top-level and nested) carries
 *      `onMissing: 'hide'` (AC-6).
 *   3. (HOS-1419) the `billing-cron` gate on `BILLING_READ_ALL` is gone with the permission.
 *   4. (HOS-1416) the `billing-settings` link was removed with the billing pages.
 *   5. Separator items are untouched — they carry no permissions or onMissing.
 *   6. The full rawConfig still passes AdminIAConfigSchema validation after T-005
 *      changes (boot-validation contract / AC-18).
 *
 * Strategy:
 *   - Import `sidebars` (registry export from sidebars.ts) to access comercialSidebar
 *     as-input (before Zod defaults are applied), then also validate via rawConfig.
 *   - Use helper functions to flatten items so new groups/links are caught automatically.
 *
 * @see apps/admin/src/config/ia/sidebars.ts — subject under test
 * @see apps/admin/src/config/ia/schema.ts   — SidebarSchema, AdminIAConfigSchema
 * @see SPEC-164 T-005 / AC-6 / AC-7 / AC-18
 */

import { PermissionEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { isPermissionGateGranted } from '@/lib/nav/permission-visibility';
import { rawConfig } from '../index';
import { AdminIAConfigSchema } from '../schema';
import { sidebars } from '../sidebars';

// ============================================================================
// HELPERS
// ============================================================================

type RawItem = {
    type: string;
    id: string;
    onMissing?: string;
    permissions?: string[];
    items?: RawItem[];
};

/**
 * Returns all `link` and `group` items from a sidebar's item tree (flat list).
 * Descends into group children. Skips `separator` items (they have no permissions
 * or onMissing by design).
 */
function collectPermissionedItems(items: RawItem[]): RawItem[] {
    const result: RawItem[] = [];
    for (const item of items) {
        if (item.type === 'separator') continue;
        result.push(item);
        if (item.type === 'group' && item.items) {
            result.push(...collectPermissionedItems(item.items));
        }
    }
    return result;
}

// ============================================================================
// SETUP
// ============================================================================

const comercialItems = sidebars.comercialSidebar?.items as RawItem[] | undefined;

// ============================================================================
// TESTS
// ============================================================================

describe('comercialSidebar IA config (SPEC-164 T-005)', () => {
    it('gates action 17 plan migration on BILLING_MIGRATE_PLAN (AC:B12:2)', () => {
        if (!comercialItems) throw new Error('comercialSidebar items not found');
        const link = collectPermissionedItems(comercialItems).find(
            (item) => item.id === 'plan-migration'
        );
        expect(link).toMatchObject({
            route: '/billing/plan-migration',
            permissions: ['BILLING_MIGRATE_PLAN'],
            onMissing: 'hide'
        });
        expect(
            isPermissionGateGranted({ gate: link?.permissions ?? [], userPermissions: [] })
        ).toBe(false);
        expect(
            isPermissionGateGranted({
                gate: link?.permissions ?? [],
                userPermissions: [PermissionEnum.BILLING_MIGRATE_PLAN]
            })
        ).toBe(true);
    });

    it('shows the permanent grant action only with its grant permission (AC:B13a:6)', () => {
        if (!comercialItems) throw new Error('comercialSidebar items not found');
        const link = collectPermissionedItems(comercialItems).find(
            (item) => item.id === 'permanent-grants'
        );
        expect(link).toMatchObject({
            route: '/billing/permanent-grants',
            permissions: ['BILLING_GRANT_COMPLIMENTARY'],
            onMissing: 'hide'
        });
        expect(
            isPermissionGateGranted({
                gate: ['BILLING_GRANT_COMPLIMENTARY'],
                userPermissions: []
            })
        ).toBe(false);
        expect(
            isPermissionGateGranted({
                gate: ['BILLING_GRANT_COMPLIMENTARY'],
                userPermissions: [PermissionEnum.BILLING_GRANT_COMPLIMENTARY]
            })
        ).toBe(true);
    });
    it('comercialSidebar is registered in the sidebars registry', () => {
        expect(sidebars).toHaveProperty('comercialSidebar');
        expect(comercialItems).toBeDefined();
    });

    it('links to actionable reconciliation marks with billing inspection permission (AC:B13a:9, I-8)', () => {
        if (!comercialItems) throw new Error('comercialSidebar items not found');
        const link = collectPermissionedItems(comercialItems).find(
            (item) => item.id === 'reconciliation-marks'
        );
        expect(link).toBeDefined();
        expect(link).toMatchObject({
            route: '/billing/reconciliation',
            permissions: ['BILLING_SUBSCRIPTION_INSPECT'],
            onMissing: 'hide'
        });
    });

    it('links to the action 21 promo code editor with its management permission (AC:B9b:9 HOS-1591)', () => {
        if (!comercialItems) throw new Error('comercialSidebar items not found');
        const link = collectPermissionedItems(comercialItems).find(
            (item) => item.id === 'promo-codes'
        );
        expect(link).toBeDefined();
        expect(link).toMatchObject({
            route: '/billing/promo-codes',
            permissions: ['BILLING_MANAGE_PROMO_CODES'],
            onMissing: 'hide'
        });
    });

    it('links to the referral admin screen with its management permission (HOS-3059)', () => {
        if (!comercialItems) throw new Error('comercialSidebar items not found');
        const link = collectPermissionedItems(comercialItems).find(
            (item) => item.id === 'referrals'
        );
        expect(link).toBeDefined();
        expect(link).toMatchObject({
            route: '/billing/referrals',
            permissions: ['BILLING_MANAGE_REFERRALS'],
            onMissing: 'hide'
        });
    });

    // ── 1 & 2. All permissioned items carry onMissing: 'hide' ────────────────

    it('every group and link item carries onMissing: "hide" (AC-6)', () => {
        if (!comercialItems) throw new Error('comercialSidebar items not found');
        const permissionedItems = collectPermissionedItems(comercialItems);
        const violations: string[] = [];
        for (const item of permissionedItems) {
            if (item.onMissing !== 'hide') {
                violations.push(
                    `item '${item.id}' (type: '${item.type}') has onMissing: '${item.onMissing ?? 'undefined (defaults to disable)'}'`
                );
            }
        }
        expect(
            violations,
            `Items missing onMissing: 'hide':\n${violations.join('\n')}`
        ).toHaveLength(0);
    });

    // ── 3. cron moved out of comercial into the platform sidebar (SPEC-161 UX) ──

    it('cron is no longer in comercial and lives in platform gated on SYSTEM_MAINTENANCE_MODE', () => {
        if (!comercialItems) throw new Error('comercialSidebar items not found');
        // The scheduled-tasks page is global ops, not billing — it must not be in comercial.
        const inComercial = collectPermissionedItems(comercialItems).find(
            (item) => item.id === 'billing-cron' || item.id === 'platform-cron'
        );
        expect(inComercial, 'cron link should no longer be in comercialSidebar').toBeUndefined();

        // It now lives in the platform sidebar, gated on SYSTEM_MAINTENANCE_MODE.
        const platformItems = sidebars.plataformaSidebar?.items as RawItem[] | undefined;
        if (!platformItems) throw new Error('plataformaSidebar items not found');
        const platformCron = collectPermissionedItems(platformItems).find(
            (item) => item.id === 'platform-cron'
        );
        expect(platformCron, 'platform-cron not found in plataformaSidebar').toBeDefined();
        expect(platformCron?.permissions).toContain('SYSTEM_MAINTENANCE_MODE');
    });

    // ── 4. billing-settings link removed ─────────────────────────────────────
    // (HOS-1416: the billing-settings link was removed with the legacy billing
    // pages, so the AC-7 gate test no longer has a subject.)

    // ── 5. Separator items are untouched ──────────────────────────────────────

    it('separator items carry no onMissing or permissions (untouched)', () => {
        if (!comercialItems) throw new Error('comercialSidebar items not found');
        const separators = comercialItems.filter((item) => item.type === 'separator');
        expect(
            separators.length,
            'Expected at least one separator in comercialSidebar'
        ).toBeGreaterThan(0);
        for (const sep of separators) {
            expect('onMissing' in sep, `separator '${sep.id}' should not have onMissing`).toBe(
                false
            );
            expect('permissions' in sep, `separator '${sep.id}' should not have permissions`).toBe(
                false
            );
        }
    });

    // ── 6. Boot-time AdminIAConfigSchema validation passes ───────────────────

    it('full rawConfig passes AdminIAConfigSchema validation after T-005 change', () => {
        const result = AdminIAConfigSchema.safeParse(rawConfig);
        expect(
            result.success,
            result.success ? '' : JSON.stringify(result.error?.issues, null, 2)
        ).toBe(true);
    });
});
