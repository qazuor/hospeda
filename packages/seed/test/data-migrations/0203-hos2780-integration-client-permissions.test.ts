/**
 * HOS-2780 (spec 8.5): `integrationClient.view` and `integrationClient.manage` reached
 * SUPER_ADMIN and ADMIN and no other role; HOS-4498 then left managing to SUPER_ADMIN
 * (0261 revokes it). A fresh DB (the baseline) and a live one end the same. The two halves are asserted against each other so
 * the dual-write cannot drift.
 */
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { describe, expect, it } from 'vitest';
import * as migration from '../../src/data-migrations/0203-hos2780-integration-client-permissions.js';
import type { SeedMigrationCtx } from '../../src/data-migrations/types.js';
import {
    ROLE_PERMISSIONS,
    SUPER_ADMIN_ONLY_PERMISSIONS
} from '../../src/required/rolePermissions.seed.js';

const actor: Actor = { id: 'actor-hos2780-seed-test', role: RoleEnum.SUPER_ADMIN, permissions: [] };

const INTEGRATION_CLIENT = [
    PermissionEnum.INTEGRATION_CLIENT_VIEW,
    PermissionEnum.INTEGRATION_CLIENT_MANAGE
];

function buildCtx(inserted: unknown[]): { ctx: SeedMigrationCtx; values: () => unknown[] } {
    let captured: unknown[] = [];
    const db = {
        insert: () => ({
            values: (rows: unknown[]) => {
                captured = rows;
                return { onConflictDoNothing: () => ({ returning: async () => inserted }) };
            }
        })
    };
    return {
        ctx: { db, actor, models: {}, services: {}, helpers: {} } as unknown as SeedMigrationCtx,
        values: () => captured
    };
}

describe('HOS-2780 integration client permissions seed', () => {
    it('is required, additive, and grants both permissions to SUPER_ADMIN and ADMIN', () => {
        // Arrange / Act
        const { meta, GRANTS } = migration;

        // Assert
        expect(meta).toEqual({
            name: '0203-hos2780-integration-client-permissions',
            group: 'required',
            destructive: false
        });
        expect(GRANTS).toHaveLength(4);
        for (const role of [RoleEnum.SUPER_ADMIN, RoleEnum.ADMIN]) {
            for (const permission of INTEGRATION_CLIENT) {
                expect(GRANTS).toContainEqual({ role, permission });
            }
        }
    });

    it('keeps the baseline in step: SUPER_ADMIN holds both, ADMIN only the view, no other role any', () => {
        for (const [role, permissions] of Object.entries(ROLE_PERMISSIONS)) {
            for (const permission of INTEGRATION_CLIENT) {
                const expected =
                    role === RoleEnum.SUPER_ADMIN ||
                    (role === RoleEnum.ADMIN &&
                        permission === PermissionEnum.INTEGRATION_CLIENT_VIEW);
                expect(permissions.includes(permission), `${role} ${permission}`).toBe(expected);
            }
        }
    });

    it('grants on a live DB exactly what the baseline grants on a fresh one', () => {
        // Arrange
        const baseline = Object.entries(ROLE_PERMISSIONS).flatMap(([role, permissions]) =>
            INTEGRATION_CLIENT.filter((permission) => permissions.includes(permission)).map(
                (permission) => ({ role, permission })
            )
        );

        const reserved: readonly PermissionEnum[] = SUPER_ADMIN_ONLY_PERMISSIONS;
        const live = migration.GRANTS.filter(
            ({ role, permission }) => role !== RoleEnum.ADMIN || !reserved.includes(permission)
        );

        // Assert
        expect([...live].sort(byKey)).toEqual([...baseline].sort(byKey));
    });

    it('writes only the declared grants and is idempotent', async () => {
        // Arrange
        const { ctx, values } = buildCtx(migration.GRANTS);

        // Act
        const first = await migration.up(ctx);
        const repeated = await migration.up(buildCtx([]).ctx);

        // Assert
        expect(first.counts?.granted).toBe(4);
        expect(values()).toEqual(migration.GRANTS);
        expect(repeated.counts).toEqual({ granted: 0, alreadyPresent: 4 });
    });
});

function byKey(
    left: { role: string; permission: string },
    right: { role: string; permission: string }
): number {
    return `${left.role}:${left.permission}`.localeCompare(`${right.role}:${right.permission}`);
}
