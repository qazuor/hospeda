/**
 * @fileoverview
 * The first real feature flag on a real database (HOS-3690, AC-F3-6.3): the
 * required seed (new databases) and data-migration 0263 (live ones) must create
 * the same row and never touch one an operator changed. Every case rolls back.
 */
import {
    type DrizzleClient,
    eq,
    featureFlags,
    getDb,
    initializeDb,
    resetDb,
    type SelectFeatureFlag
} from '@repo/db';
import { FEATURE_FLAG_REGISTRY } from '@repo/schemas';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { up } from '../../src/data-migrations/0263-hos-3690-feedback-widget-flag.js';
import type { SeedMigrationCtx } from '../../src/data-migrations/types.js';
import { ensureFeatureFlags } from '../../src/required/featureFlags.seed.js';

const KEY = 'feedback-widget';

class RollbackSignal extends Error {}

let pool: Pool;

beforeAll(() => {
    pool = new Pool({ connectionString: process.env.HOSPEDA_DATABASE_URL });
    initializeDb(pool);
});

afterAll(async () => {
    resetDb();
    await pool.end();
});

/** Runs `fn` over an empty flag table, inside a transaction that always rolls back. */
async function withoutFlags(fn: (tx: DrizzleClient) => Promise<void>): Promise<void> {
    try {
        await getDb().transaction(async (tx) => {
            await tx.delete(featureFlags);
            await fn(tx);
            throw new RollbackSignal();
        });
    } catch (error) {
        if (!(error instanceof RollbackSignal)) throw error;
    }
}

const migrate = (tx: DrizzleClient) => up({ db: tx } as unknown as SeedMigrationCtx);

const readFlags = (tx: DrizzleClient): Promise<SelectFeatureFlag[]> =>
    tx.select().from(featureFlags).where(eq(featureFlags.key, KEY));

/** Both ways of creating the flag, answering how many rows they created. */
const writers = [
    {
        name: 'the required seed',
        write: async (tx: DrizzleClient) =>
            // The seed also creates the other declared flags (HOS-55).
            (await ensureFeatureFlags({ db: tx })).filter((key) => key === KEY).length
    },
    {
        name: 'data-migration 0263',
        write: async (tx: DrizzleClient) => (await migrate(tx)).counts?.created
    }
];

describe.each(writers)('feedback-widget through $name', ({ write }) => {
    it('should create it turned on, as the code declares it', async () => {
        await withoutFlags(async (tx) => {
            expect(await write(tx)).toBe(1);

            const { defaultValue, description } = FEATURE_FLAG_REGISTRY[KEY];
            expect(await readFlags(tx)).toEqual([
                expect.objectContaining({
                    key: KEY,
                    description,
                    enabled: defaultValue,
                    isActive: true,
                    forceOnUserIds: [],
                    forceOffUserIds: [],
                    enabledForRoles: [],
                    deletedAt: null
                })
            ]);
        });
    });

    it('should create nothing on a second run', async () => {
        await withoutFlags(async (tx) => {
            await write(tx);

            expect(await write(tx)).toBe(0);
            expect(await readFlags(tx)).toHaveLength(1);
        });
    });

    it('should leave a flag an operator turned off and cut exactly as it was', async () => {
        await withoutFlags(async (tx) => {
            await tx.insert(featureFlags).values({
                key: KEY,
                description: 'Edited by an operator',
                enabled: false,
                isActive: false
            });
            const before = await readFlags(tx);

            expect(await write(tx)).toBe(0);
            expect(await readFlags(tx)).toEqual(before);
        });
    });
});

it('should leave nothing for the migration to do on a freshly seeded database', async () => {
    await withoutFlags(async (tx) => {
        await ensureFeatureFlags({ db: tx });

        expect((await migrate(tx)).counts).toEqual({ created: 0 });
    });
});
