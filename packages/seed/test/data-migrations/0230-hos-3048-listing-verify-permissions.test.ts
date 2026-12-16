/**
 * HOS-3048: `venue.verify` and `experience.verify` reach SUPER_ADMIN and ADMIN, both on a
 * fresh DB (the baseline) and on a live one (the data-migration). The two halves are
 * asserted against each other so the dual-write cannot drift.
 */
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { describe, expect, it } from 'vitest';
import * as migration from '../../src/data-migrations/0230-hos-3048-listing-verify-permissions.js';
import type { SeedMigrationCtx } from '../../src/data-migrations/types.js';
import { ROLE_PERMISSIONS } from '../../src/required/rolePermissions.seed.js';

const actor: Actor = { id: 'actor-hos3048-seed-test', role: RoleEnum.SUPER_ADMIN, permissions: [] };

function buildCtx(inserted: unknown[]) {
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

describe('HOS-3048 listing verify permissions seed grant', () => {
    it('grants both permissions to SUPER_ADMIN and ADMIN only', () => {
        // Assert
        expect(migration.GRANTS).toHaveLength(4);
        for (const role of [RoleEnum.SUPER_ADMIN, RoleEnum.ADMIN]) {
            for (const permission of [
                PermissionEnum.VENUE_VERIFY,
                PermissionEnum.EXPERIENCE_VERIFY
            ]) {
                expect(migration.GRANTS).toContainEqual({ role, permission });
            }
        }
    });

    it('keeps the baseline in step: exactly SUPER_ADMIN and ADMIN hold each permission', () => {
        for (const permission of [PermissionEnum.VENUE_VERIFY, PermissionEnum.EXPERIENCE_VERIFY]) {
            // Act
            const holders = Object.entries(ROLE_PERMISSIONS)
                .filter(([, permissions]) => permissions.includes(permission))
                .map(([role]) => role)
                .sort();

            // Assert
            expect(holders).toEqual([RoleEnum.ADMIN, RoleEnum.SUPER_ADMIN].sort());
        }
    });

    it('inserts the grants and reports granted versus already-present counts', async () => {
        // Arrange
        const { ctx, values } = buildCtx([{}, {}]);

        // Act
        const result = await migration.up(ctx);

        // Assert
        expect(values()).toEqual(migration.GRANTS);
        expect(result.counts).toEqual({ granted: 2, alreadyPresent: 2 });
    });
});
