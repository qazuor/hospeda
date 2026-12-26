/** HOS-3432 (D33): which covered periods the referral program sees. */
import { sql } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';
import { countsForReferral } from '../../../src/services/billing/referral/referral-first-charge.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';

afterAll(closeServiceTestPool);

/** Evaluates the predicate in PostgreSQL over one row that shadows both tables. */
async function counts(input: {
    readonly paymentId: string | null;
    readonly manualPaymentId: string | null;
    readonly subscriptionClass: string;
}): Promise<boolean> {
    const { rows } = await getServiceTestDb().execute<{ n: number }>(sql`
        WITH covered_period(payment_id, manual_payment_id) AS (
            VALUES (${input.paymentId}::uuid, ${input.manualPaymentId}::uuid)
        ), subscription(class) AS (VALUES (${input.subscriptionClass}::text))
        SELECT count(*)::int AS n FROM covered_period, subscription WHERE ${countsForReferral()}
    `);
    return rows[0]?.n === 1;
}

const ID = '0d3c1c1e-5f43-4b57-9a35-6d3c0e8f2a11';

describe('countsForReferral', () => {
    it.each(['PRINCIPAL', 'ACUERDO'])('counts a provider payment of a %s', async (cls) => {
        expect(await counts({ paymentId: ID, manualPaymentId: null, subscriptionClass: cls })).toBe(
            true
        );
    });

    it('counts a manual payment only of an agreement payer', async () => {
        const manual = { paymentId: null, manualPaymentId: ID };
        expect(await counts({ ...manual, subscriptionClass: 'ACUERDO' })).toBe(true);
        expect(await counts({ ...manual, subscriptionClass: 'PRINCIPAL' })).toBe(false);
    });

    it('never counts a period without money behind it', async () => {
        expect(
            await counts({ paymentId: null, manualPaymentId: null, subscriptionClass: 'ACUERDO' })
        ).toBe(false);
    });
});
