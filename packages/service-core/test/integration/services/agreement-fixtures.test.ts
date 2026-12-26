import { agreementVersionLines, eq, subscriptions } from '@repo/db';
import { afterAll, expect, it } from 'vitest';
import { type AgreementFixtureState, driftChild, seedAgreement } from './agreement-fixtures.ts';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers.ts';

afterAll(closeServiceTestPool);
const states: readonly AgreementFixtureState[] = [
    'PENDING',
    'ACTIVE',
    'GRACE',
    'SUSPENDED',
    'CANCEL_SCHEDULED',
    'CANCELLED',
    'ABANDONED',
    'CHARGE_DECLINED'
];
it.each([
    'CARD',
    'MANUAL'
] as const)('seeds valid %s aggregates in every derived state', async (paymentMethod) => {
    for (const state of states) {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({
                tx,
                paymentMethod,
                state,
                lines: [
                    { vertical: 'venue' },
                    { vertical: 'experience', inheritsTouristVip: true },
                    { vertical: 'accommodation' }
                ]
            });
            const [payer] = await tx
                .select()
                .from(subscriptions)
                .where(eq(subscriptions.id, f.payerId));
            const children = await tx
                .select()
                .from(subscriptions)
                .where(eq(subscriptions.payerSubscriptionId, f.payerId));
            const lines = await tx
                .select()
                .from(agreementVersionLines)
                .where(eq(agreementVersionLines.agreementVersionId, f.versionId));
            expect(payer).toMatchObject({
                class: 'ACUERDO',
                paymentMethod,
                vertical: null,
                agreementVersionId: f.versionId
            });
            expect(children).toHaveLength(3);
            expect(lines).toHaveLength(3);
            expect(
                children.every(
                    (child) =>
                        child.status === payer?.status &&
                        child.paymentMethod === 'AGREEMENT' &&
                        child.billingOptionId === null
                )
            ).toBe(true);
            const childId = f.childIds[0];
            if (!childId) throw new Error('Fixture has no children');
            await driftChild({ tx, childId, status: 'SUSPENDED' });
            const [drifted] = await tx
                .select()
                .from(subscriptions)
                .where(eq(subscriptions.id, childId));
            expect(drifted?.status).toBe('SUSPENDED');
        });
    }
});
