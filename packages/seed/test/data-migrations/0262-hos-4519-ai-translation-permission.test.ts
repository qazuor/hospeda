import { PermissionEnum, RoleEnum } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { describe, expect, it } from 'vitest';
import * as migration from '../../src/data-migrations/0262-hos-4519-ai-translation-permission.js';
import type { SeedMigrationCtx } from '../../src/data-migrations/types.js';
import { ROLE_PERMISSIONS } from '../../src/required/rolePermissions.seed.js';

const actor: Actor = { id: 'actor-hos4519-seed-test', role: RoleEnum.SUPER_ADMIN, permissions: [] };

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

describe('HOS-4519 AI translation permission seed grant', () => {
    it('is additive and grants on a live DB exactly what the baseline grants on a fresh one', () => {
        const baseline = Object.entries(ROLE_PERMISSIONS)
            .filter(([, permissions]) => permissions.includes(PermissionEnum.AI_TRANSLATION_MANAGE))
            .map(([role]) => ({ role, permission: PermissionEnum.AI_TRANSLATION_MANAGE }));

        expect(migration.meta).toEqual({
            name: '0262-hos-4519-ai-translation-permission',
            group: 'required',
            destructive: false
        });
        expect(baseline.map(({ role }) => role)).toEqual([RoleEnum.SUPER_ADMIN, RoleEnum.ADMIN]);
        expect(migration.GRANTS).toEqual(baseline);
    });

    it('writes only the declared grants and supports already-present rows', async () => {
        const { ctx, values } = buildCtx(migration.GRANTS);
        const first = await migration.up(ctx);
        const repeated = await migration.up(buildCtx([]).ctx);
        expect(first.counts?.granted).toBe(2);
        expect(values()).toEqual(migration.GRANTS);
        expect(repeated.counts).toEqual({ granted: 0, alreadyPresent: 2 });
    });
});
