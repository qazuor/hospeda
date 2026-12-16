/**
 * @fileoverview HOS-3104 regression: data-migrations 0221 and 0223 replayed in
 * ledger order against a real database. 0221 used to insert the program row
 * pointing at the referee discount code that only 0223 creates, so every
 * in-order replay (a fresh ledger, and each live env the referral epic reaches)
 * died on the `referee_promo_code_id` FK and aborted the whole data-migrate run.
 *
 * Uses the rollback-isolation idiom of the sibling 0222 integration test.
 */
import {
    type DrizzleClient,
    eq,
    getDb,
    initializeDb,
    promoCodes,
    referralPrograms,
    resetDb
} from '@repo/db';
import { RoleEnum } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { referralRefereePromoCodeBaseline } from '../../src/data/required/referral-referee-promo-code.js';
import type { SeedMigrationCtx } from '../../src/data-migrations/types.js';
import { loadMigrationByNumber } from './__helpers__/load-migration.js';

const m0221 = await loadMigrationByNumber({ number: '0221' });
const m0223 = await loadMigrationByNumber({ number: '0223' });

const STUB_ACTOR: Actor = {
    id: 'actor-stub-hos3104-replay',
    role: RoleEnum.SUPER_ADMIN,
    permissions: []
};

class RollbackSignal extends Error {}

let pool: Pool;

/** Runs `fn` inside a transaction that always rolls back. */
async function withRollback(fn: (tx: DrizzleClient) => Promise<void>): Promise<void> {
    try {
        await getDb().transaction(async (tx) => {
            await fn(tx);
            throw new RollbackSignal();
        });
    } catch (error) {
        if (!(error instanceof RollbackSignal)) throw error;
    }
}

const ctxFor = (tx: DrizzleClient) =>
    ({ db: tx, actor: STUB_ACTOR }) as unknown as SeedMigrationCtx;

describe('HOS-3104 data-migrations 0221 then 0223 (real database)', () => {
    beforeAll(() => {
        if (!process.env.HOSPEDA_DATABASE_URL) {
            throw new Error(
                'HOSPEDA_DATABASE_URL is not set: is the integration global-setup wired?'
            );
        }
        pool = new Pool({ connectionString: process.env.HOSPEDA_DATABASE_URL });
        resetDb();
        initializeDb(pool);
    });
    afterAll(async () => {
        await pool.end();
        resetDb();
    });

    it('replays with no program row and no code, ending with the program pointing at the code', async () => {
        await withRollback(async (tx) => {
            // Arrange: the state before either migration ran.
            await tx.delete(referralPrograms).where(eq(referralPrograms.id, 1));
            await tx
                .delete(promoCodes)
                .where(eq(promoCodes.id, referralRefereePromoCodeBaseline.id));

            // Act
            const first = await m0221.up(ctxFor(tx));
            const afterFirst = await tx
                .select({ pointer: referralPrograms.refereePromoCodeId })
                .from(referralPrograms)
                .where(eq(referralPrograms.id, 1));
            const second = await m0223.up(ctxFor(tx));

            // Assert
            expect(first.summary).toMatch(/^Inserted/);
            expect(afterFirst).toEqual([{ pointer: null }]);
            expect(second.counts).toEqual({ codeInserted: 1, programPointed: 1 });
            const program = await tx
                .select({ pointer: referralPrograms.refereePromoCodeId })
                .from(referralPrograms)
                .where(eq(referralPrograms.id, 1));
            expect(program).toEqual([{ pointer: referralRefereePromoCodeBaseline.id }]);
        });
    });
});
