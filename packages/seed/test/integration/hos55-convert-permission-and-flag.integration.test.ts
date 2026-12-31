/**
 * HOS-55 (U2.6) against a real migrated PostgreSQL database: what 0265 adds, that a second run
 * changes nothing, that a flag already switched on stays on, and that a fresh database and a
 * migrated one end with the same grants and the same flag. Every case is rolled back.
 */
import { type DrizzleClient, featureFlags, rolePermission } from '@repo/db';
import { PermissionEnum, type RoleEnum } from '@repo/schemas';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { up } from '../../src/data-migrations/0265-hos55-convert-permission-and-flag.js';
import { ensureFeatureFlags } from '../../src/required/featureFlags.seed.js';
import { ROLE_PERMISSIONS } from '../../src/required/rolePermissions.seed.js';

const FLAG_KEY = 'accommodation-families';
const ROLLBACK = new Error('rollback');
let pool: Pool;
let db: DrizzleClient;

beforeAll(() => {
    pool = new Pool({ connectionString: process.env.HOSPEDA_DATABASE_URL });
    db = drizzle(pool) as unknown as DrizzleClient;
});

afterAll(async () => {
    await pool?.end();
});

/** Runs a case in a transaction without grants nor flag, and undoes it. */
async function rolledBack(run: (tx: DrizzleClient) => Promise<void>): Promise<void> {
    await db
        .transaction(async (tx) => {
            await tx.delete(rolePermission);
            await tx.delete(featureFlags).where(eq(featureFlags.key, FLAG_KEY));
            await run(tx as unknown as DrizzleClient);
            throw ROLLBACK;
        })
        .catch((error: unknown) => {
            if (error !== ROLLBACK) throw error;
        });
}

const migrate = (tx: DrizzleClient) => up({ db: tx } as unknown as Parameters<typeof up>[0]);

/** The baseline grants, optionally without the permission of this migration. */
function baseline({ withConvert }: { readonly withConvert: boolean }) {
    return Object.entries(ROLE_PERMISSIONS).flatMap(([role, permissions]) =>
        [...new Set(permissions)]
            .filter((p) => withConvert || p !== PermissionEnum.ACCOMMODATION_CONVERT)
            .map((permission) => ({ role: role as RoleEnum, permission }))
    );
}

/** Grants and flag, without the generated id and dates. */
async function state(tx: DrizzleClient) {
    const grants = await tx.select().from(rolePermission);
    const flags = await tx.select().from(featureFlags).where(eq(featureFlags.key, FLAG_KEY));
    return {
        grants: grants.map(({ role, permission }) => `${role}:${permission}`).sort(),
        flags: flags.map(({ id: _id, createdAt: _c, updatedAt: _u, ...flag }) => flag)
    };
}

describe('0265 on a real database (HOS-4017)', () => {
    it('adds exactly two grants and the flag off, and nothing the second time', async () => {
        await rolledBack(async (tx) => {
            const first = await migrate(tx);
            const after = await state(tx);
            const second = await migrate(tx);

            expect(first.counts).toEqual({ granted: 2, flagsCreated: 1 });
            expect(after.grants).toEqual([
                'ADMIN:accommodation.convert',
                'SUPER_ADMIN:accommodation.convert'
            ]);
            expect(after.flags).toHaveLength(1);
            expect(after.flags[0]).toMatchObject({
                enabled: false,
                isActive: true,
                forceOnUserIds: [],
                forceOffUserIds: [],
                enabledForRoles: []
            });
            expect(second.counts).toEqual({ granted: 0, flagsCreated: 0 });
            expect(await state(tx)).toEqual(after);
        });
    });

    it('leaves a flag that is already on as it is', async () => {
        await rolledBack(async (tx) => {
            await tx
                .insert(featureFlags)
                .values({ key: FLAG_KEY, description: 'Edited by staff', enabled: true });

            expect((await migrate(tx)).counts).toEqual({ granted: 2, flagsCreated: 0 });
            expect((await state(tx)).flags).toMatchObject([
                { description: 'Edited by staff', enabled: true }
            ]);
        });
    });

    it('leaves a fresh and a migrated database with the same grants and flag', async () => {
        const states: Array<Awaited<ReturnType<typeof state>>> = [];
        await rolledBack(async (tx) => {
            await tx.insert(rolePermission).values(baseline({ withConvert: true }));
            await ensureFeatureFlags({ db: tx });
            states.push(await state(tx));
        });
        await rolledBack(async (tx) => {
            await tx.insert(rolePermission).values(baseline({ withConvert: false }));
            await migrate(tx);
            states.push(await state(tx));
        });

        expect(states).toHaveLength(2);
        expect(states[0]?.flags).toHaveLength(1);
        expect(states[1]).toEqual(states[0]);
    });
});
