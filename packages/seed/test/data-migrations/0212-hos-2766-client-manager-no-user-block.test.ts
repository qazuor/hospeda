/**
 * @fileoverview
 * Unit tests for the `0212-hos-2766-client-manager-no-user-block` data
 * migration (HOS-2766 D-7, AC-18). `ctx.models.RRolePermissionModel` is a fake
 * backed by an in-memory `role_permission` table, so the assertions are about
 * which rows survive, not only about which calls were made. No database.
 *
 * Mold: `0123-hos1494-close-on-request-permission.test.ts` (seed parity) and
 * `0038-hos-374-cut-editor-panel-access.test.ts` (the deletion half).
 *
 * @module test/data-migrations/0212-hos-2766-client-manager-no-user-block
 */
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { describe, expect, it, vi } from 'vitest';
import * as migration from '../../src/data-migrations/0212-hos-2766-client-manager-no-user-block.js';
import type { SeedMigrationCtx } from '../../src/data-migrations/types.js';
import { ROLE_PERMISSIONS } from '../../src/required/rolePermissions.seed.js';

const actor: Actor = { id: 'actor-hos2766-seed-test', role: RoleEnum.SUPER_ADMIN, permissions: [] };

type Row = { readonly role: RoleEnum; readonly permission: PermissionEnum };

/**
 * Builds a ctx whose `RRolePermissionModel.hardDelete` deletes, from a shared
 * in-memory table, every row matching ALL the keys of its `where` (the
 * composite primary key), and returns how many it removed, like the real model.
 */
function buildCtx(initialRows: readonly Row[]): {
    ctx: SeedMigrationCtx;
    rows: () => readonly Row[];
    hardDelete: ReturnType<typeof vi.fn>;
} {
    let table: Row[] = [...initialRows];
    const hardDelete = vi.fn(async (where: Partial<Row>) => {
        const matches = (row: Row) =>
            Object.entries(where).every(([key, value]) => row[key as keyof Row] === value);
        const before = table.length;
        table = table.filter((row) => !matches(row));
        return before - table.length;
    });
    class FakeRRolePermissionModel {
        hardDelete = hardDelete;
    }
    const ctx = {
        db: { __fakeDb: true },
        actor,
        models: { RRolePermissionModel: FakeRRolePermissionModel },
        services: {},
        helpers: {}
    } as unknown as SeedMigrationCtx;
    return { ctx, rows: () => table, hardDelete };
}

/** The pre-HOS-2766 state of the three USER_BLOCK grants, plus an unrelated one. */
const LIVE_ROWS: readonly Row[] = [
    { role: RoleEnum.SUPER_ADMIN, permission: PermissionEnum.USER_BLOCK },
    { role: RoleEnum.ADMIN, permission: PermissionEnum.USER_BLOCK },
    { role: RoleEnum.CLIENT_MANAGER, permission: PermissionEnum.USER_BLOCK },
    { role: RoleEnum.CLIENT_MANAGER, permission: PermissionEnum.USER_READ_ALL }
];

describe('0212-hos-2766-client-manager-no-user-block meta', () => {
    it('is a required, destructive migration (it narrows access)', () => {
        expect(migration.meta).toEqual({
            name: '0212-hos-2766-client-manager-no-user-block',
            group: 'required',
            destructive: true
        });
    });

    it('removes exactly the grant the baseline no longer has', () => {
        expect(migration.GRANT_TO_REMOVE).toEqual({
            role: RoleEnum.CLIENT_MANAGER,
            permission: PermissionEnum.USER_BLOCK
        });
        expect(ROLE_PERMISSIONS[RoleEnum.CLIENT_MANAGER]).not.toContain(PermissionEnum.USER_BLOCK);
        expect(ROLE_PERMISSIONS[RoleEnum.SUPER_ADMIN]).toContain(PermissionEnum.USER_BLOCK);
        expect(ROLE_PERMISSIONS[RoleEnum.ADMIN]).toContain(PermissionEnum.USER_BLOCK);
    });
});

describe('0212-hos-2766-client-manager-no-user-block up()', () => {
    it('deletes the (CLIENT_MANAGER, user.block) row and nothing else', async () => {
        // Arrange
        const { ctx, rows, hardDelete } = buildCtx(LIVE_ROWS);

        // Act
        const result = await migration.up(ctx);

        // Assert
        expect(result.counts).toEqual({ removed: 1 });
        expect(hardDelete).toHaveBeenCalledWith(
            { role: RoleEnum.CLIENT_MANAGER, permission: PermissionEnum.USER_BLOCK },
            ctx.db
        );
        expect(rows()).toEqual([
            { role: RoleEnum.SUPER_ADMIN, permission: PermissionEnum.USER_BLOCK },
            { role: RoleEnum.ADMIN, permission: PermissionEnum.USER_BLOCK },
            { role: RoleEnum.CLIENT_MANAGER, permission: PermissionEnum.USER_READ_ALL }
        ]);
    });

    it('is idempotent: a second run finds zero rows and still succeeds', async () => {
        // Arrange
        const { ctx, rows } = buildCtx(LIVE_ROWS);
        await migration.up(ctx);
        const afterFirst = [...rows()];

        // Act
        const second = await migration.up(ctx);

        // Assert
        expect(second.counts).toEqual({ removed: 0 });
        expect(second.summary).toMatch(/removed 0/);
        expect(rows()).toEqual(afterFirst);
    });

    it('succeeds on a database seeded from the new baseline (row never existed)', async () => {
        // Arrange
        const { ctx, rows } = buildCtx(
            LIVE_ROWS.filter(
                (row) =>
                    row.role !== RoleEnum.CLIENT_MANAGER ||
                    row.permission !== PermissionEnum.USER_BLOCK
            )
        );

        // Act
        const result = await migration.up(ctx);

        // Assert
        expect(result.counts).toEqual({ removed: 0 });
        expect(rows()).toHaveLength(3);
    });
});
