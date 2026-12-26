import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { eq } from 'drizzle-orm';
import { afterAll, expect, it, vi } from 'vitest';
import { RRolePermissionModel } from '../../src/models/user/rRolePermission.model.ts';
import { rolePermission } from '../../src/schemas/user/r_role_permission.dbschema.ts';
import { closeTestPool, withTestTransaction } from './helpers.ts';

afterAll(closeTestPool);

it('returns 308 real role_permission rows with a single select', async () => {
    await withTestTransaction(async (tx) => {
        const role = RoleEnum.ADMIN;
        const permissions = Object.values(PermissionEnum).slice(0, 308);
        await tx.delete(rolePermission).where(eq(rolePermission.role, role));
        await tx
            .insert(rolePermission)
            .values(permissions.map((permission) => ({ role, permission })));

        const select = vi.spyOn(tx, 'select');
        const rows = await new RRolePermissionModel().findAllRows({
            where: { role },
            maxRows: 2000,
            tx
        });

        expect(rows).toHaveLength(308);
        expect(new Set(rows.map((row) => row.permission))).toEqual(new Set(permissions));
        expect(select).toHaveBeenCalledTimes(1);
    });
});
