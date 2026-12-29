/**
 * @fileoverview HOS-4498: the frozen split between ADMIN and SUPER_ADMIN.
 *
 * ADMIN's baseline is "every permission except `SUPER_ADMIN_ONLY_PERMISSIONS`", so a
 * new `PermissionEnum` value would reach fresh databases on its own and never reach
 * the live ones. The classification test closes that: it fails until somebody either
 * adds the permission to the list or ships the data-migration that grants it.
 */
import {
    PermissionEnum,
    RoleEnum,
    SUPER_ADMIN_EXCLUSIVE_PERMISSIONS,
    SUPER_ADMIN_ONLY_PERMISSIONS
} from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { discoverMigrationFiles } from '../../src/data-migrations/discover.js';
import { ROLE_PERMISSIONS } from '../../src/required/rolePermissions.seed.js';

/** Number of the migration that froze the split (0261). */
const SPLIT_MIGRATION = 261;

type PermissionKey = keyof typeof PermissionEnum;

const ALL_KEYS = Object.keys(PermissionEnum) as PermissionKey[];
const ADMIN = new Set<PermissionEnum>(ROLE_PERMISSIONS[RoleEnum.ADMIN]);
const SUPER_ADMIN_ONLY = new Set<PermissionEnum>(SUPER_ADMIN_ONLY_PERMISSIONS);

/**
 * The owner's rule in its own words (2026-12-26): whole families by enum KEY, since
 * the values mix two spellings, plus the permissions named one by one.
 */
const RESERVED_FAMILIES = /^(BILLING_|EXCHANGE_RATE_|SETTINGS_|PERMISSION_|ACCOUNT_ACT_AS)/;
/** Money by name, wherever the word sits in the key (`SERVICE_ORDER_PRICING_MANAGE`). */
const RESERVED_MONEY_WORDS =
    /(^|_)(PAYMENT|REFUND|INVOICE|CREDIT_NOTE|PURCHASES?|DISCOUNT_CODE|PRICING)(_|$)/;
const RESERVED_ONE_BY_ONE: readonly PermissionKey[] = [
    'TRIAL_EXTEND',
    'PARTNER_CONFIGURE_BILLING',
    'COMMERCIAL_PROPOSAL_MANAGE',
    'MAINTENANCE_MODE_WRITE',
    'SYSTEM_MAINTENANCE_MODE',
    'FEATURE_FLAG_MANAGE',
    'AI_SETTINGS_MANAGE',
    'INTEGRATION_CLIENT_MANAGE',
    'INTEGRATION_MERCADOLIBRE_MANAGE',
    'REVALIDATION_CONFIG_EDIT',
    'METRICS_RESET',
    'ANALYTICS_SESSION_RECORDING_MANAGE',
    'ANALYTICS_TRACKING_MODE_MANAGE',
    'USER_UPDATE_ROLES',
    'USER_MANAGE_SUPER_ADMIN_ROLE',
    'USER_BLOCK_PRIVILEGED',
    'ACCESS_PERMISSIONS_MANAGE'
];

/** Permissions a data-migration from 0261 onwards grants to ADMIN through `GRANTS`. */
async function readShippedAdminGrants(): Promise<ReadonlySet<PermissionEnum>> {
    const migrations = (await discoverMigrationFiles()).filter(
        ({ numericPrefix }) => numericPrefix >= SPLIT_MIGRATION
    );
    const shipped = new Set<PermissionEnum>();
    for (const { filePath } of migrations) {
        const { GRANTS = [] } = (await import(/* @vite-ignore */ filePath)) as {
            readonly GRANTS?: ReadonlyArray<{
                readonly role: RoleEnum;
                readonly permission: PermissionEnum;
            }>;
        };
        for (const { role, permission } of GRANTS) {
            if (role === RoleEnum.ADMIN) shipped.add(permission);
        }
    }
    return shipped;
}

describe('HOS-4498 ADMIN / SUPER_ADMIN permission split', () => {
    it('puts every permission on exactly one side', () => {
        const misplaced = ALL_KEYS.filter(
            (key) => ADMIN.has(PermissionEnum[key]) === SUPER_ADMIN_ONLY.has(PermissionEnum[key])
        );

        expect(ALL_KEYS.length).toBeGreaterThan(0);
        expect(misplaced).toEqual([]);
        expect(ROLE_PERMISSIONS[RoleEnum.ADMIN]).toHaveLength(ADMIN.size);
        expect(SUPER_ADMIN_ONLY_PERMISSIONS).toHaveLength(SUPER_ADMIN_ONLY.size);
    });

    it('reserves for SUPER_ADMIN exactly what the owner reserved', () => {
        const expected = ALL_KEYS.filter(
            (key) =>
                key !== 'BILLING_VIEW_OWN' &&
                (RESERVED_FAMILIES.test(key) ||
                    RESERVED_MONEY_WORDS.test(key) ||
                    RESERVED_ONE_BY_ONE.includes(key))
        );
        const actual = ALL_KEYS.filter((key) => SUPER_ADMIN_ONLY.has(PermissionEnum[key]));

        expect(actual).toEqual(expected);
    });

    it('forces a decision on every new permission: reserve it or ship its ADMIN grant', async () => {
        const shipped = await readShippedAdminGrants();
        const undecided = ALL_KEYS.filter(
            (key) => ADMIN.has(PermissionEnum[key]) && !shipped.has(PermissionEnum[key])
        );

        expect(
            undecided,
            'Unclassified permission(s). Charging, critical configuration or access control: add them to ' +
                'SUPER_ADMIN_ONLY_PERMISSIONS (@repo/schemas). Anything else belongs to ADMIN: ship a ' +
                'data-migration (pnpm db:seed:make) that exports GRANTS with { role: ADMIN, permission }.'
        ).toEqual([]);
        // Imports every data-migration from 0261 on: slow with a cold cache in CI.
    }, 60_000);

    it('covers every permission locked to the SUPER_ADMIN role', () => {
        const uncovered = SUPER_ADMIN_EXCLUSIVE_PERMISSIONS.filter(
            (permission) => !SUPER_ADMIN_ONLY.has(permission)
        );

        expect(SUPER_ADMIN_EXCLUSIVE_PERMISSIONS.length).toBeGreaterThan(0);
        expect(uncovered).toEqual([]);
    });
});
