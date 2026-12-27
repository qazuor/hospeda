/**
 * HOS-2939 (D-4): `whatsapp.linkReview.manage` reached SUPER_ADMIN alone here;
 * HOS-4498 added ADMIN (0261). A fresh DB (the baseline) and a live one (both
 * data-migrations) end with the same holders. The two halves are asserted against each other so the
 * dual-write cannot drift.
 */
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { describe, expect, it } from 'vitest';
import * as migration from '../../src/data-migrations/0211-hos-2939-whatsapp-link-review-permission.js';
import * as split from '../../src/data-migrations/0261-hos-4498-admin-permission-split.js';
import type { SeedMigrationCtx } from '../../src/data-migrations/types.js';
import { ROLE_PERMISSIONS } from '../../src/required/rolePermissions.seed.js';

const actor: Actor = { id: 'actor-hos2939-seed-test', role: RoleEnum.SUPER_ADMIN, permissions: [] };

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

describe('HOS-2939 WhatsApp link review permission seed grant', () => {
    it('declares an additive migration granting the permission to SUPER_ADMIN only', () => {
        expect(migration.meta).toEqual({
            name: '0211-hos-2939-whatsapp-link-review-permission',
            group: 'required',
            destructive: false
        });
        expect(migration.GRANTS).toEqual([
            { role: RoleEnum.SUPER_ADMIN, permission: PermissionEnum.WHATSAPP_LINK_REVIEW_MANAGE }
        ]);
    });

    it('keeps the baseline in step: SUPER_ADMIN and ADMIN hold the permission', () => {
        const holders = Object.entries(ROLE_PERMISSIONS)
            .filter(([, permissions]) =>
                permissions.includes(PermissionEnum.WHATSAPP_LINK_REVIEW_MANAGE)
            )
            .map(([role]) => role);
        expect(holders).toEqual([RoleEnum.SUPER_ADMIN, RoleEnum.ADMIN]);
    });

    it('grants on a live DB exactly what the baseline grants on a fresh one', () => {
        const baseline = Object.entries(ROLE_PERMISSIONS)
            .filter(([, permissions]) =>
                permissions.includes(PermissionEnum.WHATSAPP_LINK_REVIEW_MANAGE)
            )
            .map(([role]) => ({ role, permission: PermissionEnum.WHATSAPP_LINK_REVIEW_MANAGE }));
        const granted = [...migration.GRANTS, ...split.GRANTS].filter(
            ({ permission }) => permission === PermissionEnum.WHATSAPP_LINK_REVIEW_MANAGE
        );
        expect(granted).toEqual(baseline);
    });

    it('writes only the declared grant and supports already-present rows', async () => {
        const { ctx, values } = buildCtx(migration.GRANTS);
        const first = await migration.up(ctx);
        const repeated = await migration.up(buildCtx([]).ctx);
        expect(first.counts?.granted).toBe(1);
        expect(values()).toEqual(migration.GRANTS);
        expect(repeated.counts).toEqual({ granted: 0, alreadyPresent: 1 });
    });
});
