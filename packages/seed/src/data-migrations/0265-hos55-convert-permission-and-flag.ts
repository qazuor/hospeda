/**
 * HOS-55 (U2.6): lets staff convert listings into a complex or hotel, and creates the flag
 * `accommodation-families`, switched off.
 *
 * Run `db:migrate` (0353) first, or the new enum value fails with
 * `invalid input value for enum permission_enum`. Fresh databases get the same grants from
 * `rolePermissions.seed.ts` and the same flag from `featureFlags.seed.ts`, which reads the flag
 * registry. The values are written here by hand: the registry may change, and this migration must
 * not change with it.
 */
import { type DrizzleClient, featureFlags, rolePermission } from '@repo/db';
import { ACCOMMODATION_FAMILIES_FLAG_KEY, PermissionEnum, RoleEnum } from '@repo/schemas';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/** Ledger identity of this migration. */
export const meta = {
    name: '0265-hos55-convert-permission-and-flag',
    group: 'required',
    destructive: false
} as const satisfies SeedMigrationModule['meta'];

/** The roles that already hold `LISTING_LOCATION_EXCEPTION_MANAGE`. */
export const GRANTS: Array<{ role: RoleEnum; permission: PermissionEnum }> = [
    { role: RoleEnum.SUPER_ADMIN, permission: PermissionEnum.ACCOMMODATION_CONVERT },
    { role: RoleEnum.ADMIN, permission: PermissionEnum.ACCOMMODATION_CONVERT }
];

/**
 * The flag as it is created. It is off but ACTIVE: an inactive flag ignores
 * `forceOnUserIds`, so it could not be enabled for the test accounts.
 */
export const INITIAL_ACCOMMODATION_FAMILIES_FLAG = {
    key: ACCOMMODATION_FAMILIES_FLAG_KEY,
    description:
        'Crear complejos y hoteles, y convertir alojamientos en ellos. Apagarlo no afecta a los que ya existen',
    enabled: false,
    isActive: true,
    forceOnUserIds: [],
    forceOffUserIds: [],
    enabledForRoles: []
};

/**
 * Creates the flag when it does not exist. An existing one is left as it is, because
 * someone may have switched it on.
 *
 * @param input.db - Database or transaction.
 * @returns `true` when the row was created.
 */
async function ensureAccommodationFamiliesFlag({
    db
}: {
    readonly db: DrizzleClient;
}): Promise<boolean> {
    // No conflict target: the unique index on `key` lives in extras (022).
    const rows = await db
        .insert(featureFlags)
        .values(INITIAL_ACCOMMODATION_FAMILIES_FLAG)
        .onConflictDoNothing()
        .returning({ id: featureFlags.id });
    return rows.length > 0;
}

/**
 * Adds the grants and the flag to an already seeded environment.
 *
 * @param ctx - Migration context; only `ctx.db` is used.
 * @returns How many rows were created.
 */
export async function up({ db }: SeedMigrationCtx): Promise<SeedMigrationResult> {
    const granted = await db
        .insert(rolePermission)
        .values(GRANTS)
        .onConflictDoNothing()
        .returning();
    const flagCreated = await ensureAccommodationFamiliesFlag({ db });
    return {
        summary: `HOS-55: granted ${granted.length} of ${GRANTS.length} role_permission row(s); the ${ACCOMMODATION_FAMILIES_FLAG_KEY} flag ${flagCreated ? 'was created, off' : 'already existed and was left untouched'}.`,
        counts: { granted: granted.length, flagsCreated: flagCreated ? 1 : 0 }
    };
}
