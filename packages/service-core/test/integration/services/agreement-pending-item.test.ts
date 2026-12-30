import { eq, manualPayments, subscriptions } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';
import { countOverdueForUser } from '../../../src/services/billing/subscription/declined-signup-notices';
import { countAgreementInstallmentsDue } from '../../../src/services/pending-items/sources/agreement-installment-due.source';
import { seedAgreement } from './agreement-fixtures';
import { closeServiceTestPool } from './helpers';
import { withAgreementReads } from './support/agreement-read-fixtures';

afterAll(closeServiceTestPool);
const now = new Date('2027-02-01T03:00:00Z');

describe('manual agreement pending items', () => {
    it.each([
        'PENDING',
        'GRACE'
    ] as const)('counts one %s payer and no overdue plan or child', async (state) => {
        await withAgreementReads(async (tx) => {
            const f = await seedAgreement({
                tx,
                paymentMethod: 'MANUAL',
                state,
                lines: [{ vertical: 'venue' }, { vertical: 'partner' }]
            });
            await tx
                .insert(manualPayments)
                .values({ subscriptionId: f.payerId, periodStart: now, status: 'AWAITING' });
            expect(await countAgreementInstallmentsDue({ userId: f.userId })).toBe(1);
            expect(await countOverdueForUser({ userId: f.userId, now })).toBe(0);
            expect(await countAgreementInstallmentsDue({ userId: crypto.randomUUID() })).toBe(0);
        });
    });

    it.each([
        'REGISTERED',
        'DECLARED_UNPAID',
        'ABANDONED'
    ] as const)('removes the pending item after %s', async (outcome) => {
        await withAgreementReads(async (tx) => {
            const f = await seedAgreement({ tx, paymentMethod: 'MANUAL', state: 'PENDING' });
            await tx
                .insert(manualPayments)
                .values({ subscriptionId: f.payerId, periodStart: now, status: 'AWAITING' });
            expect(await countAgreementInstallmentsDue({ userId: f.userId })).toBe(1);
            if (outcome === 'ABANDONED')
                await tx
                    .update(subscriptions)
                    .set({ status: outcome })
                    .where(eq(subscriptions.id, f.payerId));
            else
                await tx
                    .update(manualPayments)
                    .set({
                        status: outcome,
                        ...(outcome === 'REGISTERED'
                            ? { registeredAt: now, registeredBy: f.userId }
                            : {})
                    })
                    .where(eq(manualPayments.subscriptionId, f.payerId));
            expect(await countAgreementInstallmentsDue({ userId: f.userId })).toBe(0);
        });
    });

    it('counts two agreements once each', async () => {
        await withAgreementReads(async (tx) => {
            const active = await seedAgreement({ tx, paymentMethod: 'MANUAL', state: 'GRACE' });
            const offered = await seedAgreement({
                tx,
                paymentMethod: 'MANUAL',
                state: 'PENDING',
                userId: active.userId,
                lines: [{ vertical: 'partner' }]
            });
            await tx.insert(manualPayments).values(
                [active, offered].map((f) => ({
                    subscriptionId: f.payerId,
                    periodStart: now,
                    status: 'AWAITING'
                }))
            );
            expect(await countAgreementInstallmentsDue({ userId: active.userId })).toBe(2);
        });
    });
});
