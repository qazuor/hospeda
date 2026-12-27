import { type DrizzleClient, eq, subscriptions } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';
import { agreementPeriodEnd } from '../../../src/services/billing/agreement/manual-agreement-calendar.ts';
import { readAgreementPeriodTerms } from '../../../src/services/billing/agreement/read-agreement-period-terms.ts';
import {
    buildChargedReceiptSnapshot,
    buildManualReceiptSnapshot
} from '../../../src/services/billing/payment/receipt-snapshot.ts';
import { seedAgreement } from './agreement-fixtures.ts';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers.ts';

afterAll(closeServiceTestPool);

/**
 * HOS-3390: a MANUAL agreement payer's period ends through the agreement calendar
 * (D29). Entering on March 20 (day >= 15) the first installment runs to May 1,
 * never April 20 (`billingPeriodEnd`). Both read-only sites — the receipt snapshot
 * and the shared period reader — must agree.
 */
const ENTRY = '2026-03-20T15:00:00.000Z';
const MAY_1 = '2026-05-01T03:00:00.000Z';
const APR_20 = '2026-04-20T15:00:00.000Z';

async function readPayer(tx: DrizzleClient, payerId: string) {
    const [row] = await tx.select().from(subscriptions).where(eq(subscriptions.id, payerId));
    if (!row) throw new Error('payer fixture missing');
    return row;
}

describe('agreement period-end readers (HOS-3390)', () => {
    it('AC-12.52: the receipt period ends on May 1, not April 20, for a MANUAL payer', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { payerId } = await seedAgreement({
                tx,
                paymentMethod: 'MANUAL',
                cycle: 'monthly',
                lines: [{ vertical: 'venue' }],
                state: 'ACTIVE'
            });
            const payer = await readPayer(tx, payerId);
            const snapshot = await buildManualReceiptSnapshot({
                tx,
                subscription: {
                    id: payer.id,
                    class: payer.class,
                    vertical: payer.vertical,
                    planVersionId: payer.planVersionId,
                    billingOptionId: payer.billingOptionId,
                    agreementVersionId: payer.agreementVersionId
                },
                priceAt: new Date(ENTRY),
                periodStart: new Date(ENTRY)
            });
            expect(snapshot?.period).toEqual({ start: ENTRY, end: MAY_1 });
            expect(snapshot?.period?.end).not.toBe(APR_20);
        });
    });

    it('AC-12.52: the shared reader yields MANUAL terms and the calendar end', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { versionId } = await seedAgreement({
                tx,
                paymentMethod: 'MANUAL',
                cycle: 'monthly',
                lines: [{ vertical: 'venue' }],
                state: 'ACTIVE'
            });
            const terms = await readAgreementPeriodTerms({ tx, agreementVersionId: versionId });
            expect(terms.paymentMethod).toBe('MANUAL');
            expect(terms.cycleMonths).toBe(1);
            const { periodEnd } = agreementPeriodEnd({
                paymentMethod: terms.paymentMethod,
                cycleMonths: terms.cycleMonths,
                periodStart: new Date(ENTRY)
            });
            expect(periodEnd.toISOString()).toBe(MAY_1);
            expect(periodEnd.toISOString()).not.toBe(APR_20);
        });
    });

    it('a CARD payer keeps the UTC month arithmetic (billingPeriodEnd)', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { versionId } = await seedAgreement({
                tx,
                paymentMethod: 'CARD',
                cycle: 'monthly',
                lines: [{ vertical: 'venue' }],
                state: 'ACTIVE'
            });
            const terms = await readAgreementPeriodTerms({ tx, agreementVersionId: versionId });
            expect(terms.paymentMethod).toBe('CARD');
            const { periodEnd } = agreementPeriodEnd({
                paymentMethod: terms.paymentMethod,
                cycleMonths: terms.cycleMonths,
                periodStart: new Date(ENTRY)
            });
            expect(periodEnd.toISOString()).toBe(APR_20);
        });
    });

    it('AC-12.52: an annual MANUAL payer ends its period on the next January 1st', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { payerId } = await seedAgreement({
                tx,
                paymentMethod: 'MANUAL',
                cycle: 'annual',
                lines: [{ vertical: 'venue' }],
                state: 'ACTIVE'
            });
            const payer = await readPayer(tx, payerId);
            const at = new Date('2026-12-20T15:00:00.000Z');
            const snapshot = await buildManualReceiptSnapshot({
                tx,
                subscription: {
                    id: payer.id,
                    class: payer.class,
                    vertical: payer.vertical,
                    planVersionId: payer.planVersionId,
                    billingOptionId: payer.billingOptionId,
                    agreementVersionId: payer.agreementVersionId
                },
                priceAt: at,
                periodStart: at
            });
            expect(snapshot?.period?.end).toBe('2028-01-01T03:00:00.000Z');
        });
    });

    it('AC-12.52: a CARD payer receipt ends its period only when coverage was written', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { payerId } = await seedAgreement({
                tx,
                paymentMethod: 'CARD',
                cycle: 'monthly',
                lines: [{ vertical: 'venue' }],
                state: 'ACTIVE'
            });
            const payer = await readPayer(tx, payerId);
            const at = new Date('2026-12-20T15:00:00.000Z');
            const charged = (coverageWritten: boolean) =>
                buildChargedReceiptSnapshot({
                    tx,
                    payment: {
                        id: crypto.randomUUID(),
                        amount: 1500,
                        currency: 'ARS',
                        addonInstanceId: null
                    },
                    subscription: {
                        id: payer.id,
                        class: payer.class,
                        vertical: payer.vertical,
                        planVersionId: payer.planVersionId,
                        billingOptionId: payer.billingOptionId,
                        agreementVersionId: payer.agreementVersionId
                    },
                    chargeCreatedAt: at,
                    coverageWritten
                });
            expect((await charged(true))?.period?.end).toBe('2027-01-20T15:00:00.000Z');
            expect((await charged(false))?.period).toBeNull();
        });
    });
});
