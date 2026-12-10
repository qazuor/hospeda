/**
 * HOS-2766 (D-10): `user.block.privileged` reaches SUPER_ADMIN and only
 * SUPER_ADMIN, both on a fresh DB (the baseline) and on a live one (the
 * data-migration). The two halves are asserted against each other so the
 * dual-write cannot drift.
 */
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { describe, expect, it } from 'vitest';
import * as migration from '../../src/data-migrations/0213-hos-2766-super-admin-user-block-privileged.js';
import type { SeedMigrationCtx } from '../../src/data-migrations/types.js';
import { ROLE_PERMISSIONS } from '../../src/required/rolePermissions.seed.js';

const actor: Actor = { id: 'actor-hos2766-seed-test', role: RoleEnum.SUPER_ADMIN, permissions: [] };

/**
 * Builds a fake migration context whose insert chain records the rows it was
 * given and resolves `returning()` to `inserted`.
 */
function buildCtx(inserted: unknown[]) {
    let captured: unknown[] = [];
    let conflictIgnored = false;
    const db = {
        insert: () => ({
            values: (rows: unknown[]) => {
                captured = rows;
                return {
                    onConflictDoNothing: () => {
                        conflictIgnored = true;
                        return { returning: async () => inserted };
                    }
                };
            }
        })
    };
    return {
        ctx: { db, actor, models: {}, services: {}, helpers: {} } as unknown as SeedMigrationCtx,
        values: () => captured,
        conflictIgnored: () => conflictIgnored
    };
}

describe('0213 HOS-2766 SUPER_ADMIN user.block.privileged grant', () => {
    it('declares an additive required migration granting the permission to SUPER_ADMIN only', () => {
        // Assert
        expect(migration.meta).toEqual({
            name: '0213-hos-2766-super-admin-user-block-privileged',
            group: 'required',
            destructive: false
        });
        expect(migration.GRANTS).toEqual([
            { role: RoleEnum.SUPER_ADMIN, permission: PermissionEnum.USER_BLOCK_PRIVILEGED }
        ]);
    });

    it('grants on a live DB exactly what the baseline grants on a fresh one', () => {
        // Arrange
        const baseline = Object.entries(ROLE_PERMISSIONS)
            .filter(([, permissions]) => permissions.includes(PermissionEnum.USER_BLOCK_PRIVILEGED))
            .map(([role]) => ({ role, permission: PermissionEnum.USER_BLOCK_PRIVILEGED }));

        // Assert
        expect(migration.GRANTS).toEqual(baseline);
        expect(ROLE_PERMISSIONS[RoleEnum.ADMIN]).not.toContain(
            PermissionEnum.USER_BLOCK_PRIVILEGED
        );
    });

    it('inserts the grant once, ignoring conflicts, and reports a re-run as already present', async () => {
        // Arrange
        const first = buildCtx(migration.GRANTS);
        const repeated = buildCtx([]);

        // Act
        const firstResult = await migration.up(first.ctx);
        const repeatedResult = await migration.up(repeated.ctx);

        // Assert
        expect(first.values()).toEqual(migration.GRANTS);
        expect(first.conflictIgnored()).toBe(true);
        expect(firstResult.counts).toEqual({ granted: 1, alreadyPresent: 0 });
        expect(repeatedResult.counts).toEqual({ granted: 0, alreadyPresent: 1 });
    });
});
