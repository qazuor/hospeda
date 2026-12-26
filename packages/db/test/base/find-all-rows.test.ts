import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { eq } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it, vi } from 'vitest';
import { RRolePermissionModel } from '../../src/models/user/rRolePermission.model.ts';
import { rolePermission } from '../../src/schemas/user/r_role_permission.dbschema.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { DbError } from '../../src/utils/error.ts';

const permissions = Object.values(PermissionEnum);
const rows = permissions.slice(0, 308).map((permission) => ({ role: RoleEnum.ADMIN, permission }));
const where = { role: RoleEnum.ADMIN };
const model = new RRolePermissionModel();

function createTransaction({ data = rows }: { readonly data?: typeof rows } = {}) {
    const limit = vi.fn(async (size: number) => data.slice(0, size));
    const orderBy = vi.fn(() => ({ limit }));
    const whereClause = vi.fn(() => ({ orderBy, limit }));
    const from = vi.fn(() => ({ where: whereClause }));
    const select = vi.fn(() => ({ from }));
    return { tx: { select } as unknown as DrizzleClient, select, whereClause, orderBy, limit };
}

describe('findAllRows', () => {
    it('reads all 308 matches in one query', async () => {
        const { tx, select, limit } = createTransaction();

        await expect(model.findAllRows({ where, maxRows: 2000, tx })).resolves.toEqual(rows);
        expect(select).toHaveBeenCalledTimes(1);
        expect(limit).toHaveBeenCalledExactlyOnceWith(2001);
    });

    it('returns all rows at the exact bound', async () => {
        const data = rows.slice(0, 2);
        const { tx } = createTransaction({ data });

        await expect(model.findAllRows({ where, maxRows: 2, tx })).resolves.toEqual(data);
    });

    it('rejects overflow instead of returning partial rows', async () => {
        const { tx } = createTransaction();

        const result = model.findAllRows({ where, maxRows: 2, tx });
        await expect(result).rejects.toBeInstanceOf(DbError);
        await expect(result).rejects.toMatchObject({
            method: 'findAllRows',
            cause: expect.any(Error)
        });
    });

    it.each([
        0,
        -1,
        1.5,
        Infinity,
        NaN
    ])('rejects invalid maxRows %s before querying', async (maxRows) => {
        const { tx, select } = createTransaction();

        await expect(model.findAllRows({ where, maxRows, tx })).rejects.toBeInstanceOf(DbError);
        expect(select).not.toHaveBeenCalled();
    });

    it('combines conditions and orders on the supplied transaction', async () => {
        const { tx, whereClause, orderBy } = createTransaction();
        const permission = permissions[0];

        await model.findAllRows({
            where,
            maxRows: 2000,
            sortBy: 'permission',
            sortOrder: 'desc',
            additionalConditions: [eq(rolePermission.permission, permission)],
            tx
        });

        const dialect = new PgDialect();
        const [[filter]] = whereClause.mock.calls as unknown as [[ReturnType<typeof eq>]];
        const [[order]] = orderBy.mock.calls as unknown as [[ReturnType<typeof eq>]];
        expect(dialect.sqlToQuery(filter)).toMatchObject({
            sql: '("role_permission"."role" = $1 and "role_permission"."permission" = $2)',
            params: [RoleEnum.ADMIN, permission]
        });
        expect(dialect.sqlToQuery(order).sql).toBe('"role_permission"."permission" desc');
    });

    it('preserves the driver failure as the cause', async () => {
        const { tx, limit } = createTransaction();
        const cause = new Error('query failed');
        limit.mockRejectedValueOnce(cause);

        await expect(model.findAllRows({ where, maxRows: 2000, tx })).rejects.toMatchObject({
            cause
        });
    });
});
