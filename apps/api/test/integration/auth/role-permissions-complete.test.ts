import { getDb, rolePermission } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it } from 'vitest';
import {
    getPermissionsForRoles,
    invalidateRolePermissionsCache,
    readPermissionsForRolesUncached
} from '../../../src/utils/role-permissions-cache';
import { testDb } from '../../e2e/setup/test-database';

beforeAll(async () => testDb.setup());
afterAll(async () => testDb.teardown());

it('resolves the complete ADMIN permission set from PostgreSQL, with or without cache', async () => {
    const role = RoleEnum.ADMIN;
    const permissions = Object.values(PermissionEnum).slice(0, 308);
    const db = getDb();
    const matchesAdmin = eq(rolePermission.role, role);
    invalidateRolePermissionsCache();
    try {
        const addedRows = await db
            .insert(rolePermission)
            .values(permissions.map((permission) => ({ role, permission })))
            .onConflictDoNothing()
            .returning({ permission: rolePermission.permission });
        try {
            const rows = await db.select().from(rolePermission).where(matchesAdmin);
            expect(rows.length).toBeGreaterThanOrEqual(308);
            const expected = new Set(rows.map((row) => row.permission));
            const input = { roles: [role] };

            expect(new Set(await getPermissionsForRoles(input))).toEqual(expected);
            expect(new Set(await getPermissionsForRoles(input))).toEqual(expected);
            expect(new Set(await readPermissionsForRolesUncached(input))).toEqual(expected);
        } finally {
            if (addedRows.length > 0) {
                await db.delete(rolePermission).where(
                    and(
                        matchesAdmin,
                        inArray(
                            rolePermission.permission,
                            addedRows.map((row) => row.permission)
                        )
                    )
                );
            }
        }
    } finally {
        invalidateRolePermissionsCache();
    }
});
