/**
 * HOS-2780 PR 3 against PostgreSQL: the billing tables capture their writes
 * (extras/061 with the PR 3 `active` flags) and the PRODUCTION translators turn the
 * captured facts into contract events through the production read port.
 *
 * - AC-5 (event side): a raw SQL status UPDATE that no service knows about becomes
 *   `subscription.status_changed`.
 * - Spec 7.4 / R-6 (AC-9 list prices): a price read "as of the fact" with real
 *   facts, in both orderings: a price change committed AFTER the subscription's
 *   fact is undone through the later fact's `old`; one made BEFORE it is the price
 *   the subscription was sold at. Plus the precondition of that argument: the fact
 *   id sequence hands out ids in call order (`cache_size` 1).
 * - AC-12: the same provider charge notified twice credits one covered period, so
 *   it produces exactly one `payment.credited`.
 *
 * The rolled-back tests call the translator on the transaction's own facts, which
 * is the relay's code and read port minus the commit (the relay's xmin rule is
 * covered by integration-relay-translate).
 */
import { and, coveredPeriods, type DrizzleClient, eq, payments, sql } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';
import { recordChargeFact } from '../../../src/services/billing/payment/record-charge-fact.service.js';
import {
    closeServiceTestPool,
    getServiceTestDb,
    isServiceTestDbAvailable,
    withServiceTestTransaction
} from './helpers';
import {
    expectValid,
    factsOf,
    insertPlan,
    insertUser,
    translate
} from './integration-translators.kit';
import { paymentFixture } from './support/payment-fixtures.js';

afterAll(closeServiceTestPool);

/** Inserts a PRINCIPAL card subscription on the plan through raw SQL; returns its id. */
async function insertSubscription(input: {
    readonly tx: DrizzleClient;
    readonly userId: string;
    readonly planVersionId: string;
    readonly billingOptionId: string;
}): Promise<string> {
    const result = await input.tx.execute<{ id: string }>(
        sql`INSERT INTO subscription (user_id, vertical, payment_method, status, class, plan_version_id, billing_option_id)
            VALUES (${input.userId}, 'accommodation', 'CARD', 'PENDING_AUTHORIZATION', 'PRINCIPAL',
                    ${input.planVersionId}, ${input.billingOptionId})
            RETURNING id`
    );
    return String(result.rows[0]?.id);
}

describe('AC-5: a raw SQL subscription status change becomes subscription.status_changed', () => {
    it.skipIf(!isServiceTestDbAvailable())(
        'translates the INSERT and the unknown UPDATE with the production translator',
        async () => {
            await withServiceTestTransaction(async (tx) => {
                // Arrange
                const userId = await insertUser(tx, 'itr-billing');
                const plan = await insertPlan(tx);
                const subscriptionId = await insertSubscription({ tx, userId, ...plan });

                // Act: a write no service knows about.
                await tx.execute(
                    sql`UPDATE subscription SET status = 'ACTIVE' WHERE id = ${subscriptionId}`
                );
                const drafts = await translate({
                    tx,
                    table: 'subscription',
                    rowId: subscriptionId
                });

                // Assert
                expectValid(drafts);
                expect(drafts.map((draft) => draft.type)).toEqual([
                    'subscription.created',
                    'subscription.status_changed'
                ]);
                expect(drafts[1]?.subject).toEqual({ userId, vertical: 'accommodation' });
                expect(drafts[1]?.data).toEqual({
                    subscriptionId,
                    chainId: subscriptionId,
                    from: 'PENDING_AUTHORIZATION',
                    to: 'ACTIVE',
                    cancellationReason: null,
                    serviceEndsAt: null
                });
            });
        }
    );
});

describe('spec 7.4 / R-6: list price as of the fact, with real facts', () => {
    it.skipIf(!isServiceTestDbAvailable())(
        'a price change AFTER the subscription fact does not leak into it (later fact old)',
        async () => {
            await withServiceTestTransaction(async (tx) => {
                // Arrange: sold at 150 000, then the option is repriced to 199 000.
                const userId = await insertUser(tx, 'itr-billing');
                const plan = await insertPlan(tx);
                const subscriptionId = await insertSubscription({ tx, userId, ...plan });
                await tx.execute(
                    sql`UPDATE billing_option SET amount = 199000 WHERE id = ${plan.billingOptionId}`
                );

                // Act
                const [created] = await translate({
                    tx,
                    table: 'subscription',
                    rowId: subscriptionId
                });

                // Assert
                expect(created?.data).toMatchObject({
                    plan: { listAmountMinor: 150000, monthlyListAmountMinor: 150000 }
                });
            });
        }
    );

    it.skipIf(!isServiceTestDbAvailable())(
        'a price change BEFORE the subscription fact is the price it was sold at (live value)',
        async () => {
            await withServiceTestTransaction(async (tx) => {
                // Arrange: repriced to 199 000 first, then sold.
                const userId = await insertUser(tx, 'itr-billing');
                const plan = await insertPlan(tx);
                await tx.execute(
                    sql`UPDATE billing_option SET amount = 199000 WHERE id = ${plan.billingOptionId}`
                );
                const subscriptionId = await insertSubscription({ tx, userId, ...plan });

                // Act
                const [created] = await translate({
                    tx,
                    table: 'subscription',
                    rowId: subscriptionId
                });

                // Assert
                expect(created?.data).toMatchObject({ plan: { listAmountMinor: 199000 } });
            });
        }
    );

    it.skipIf(!isServiceTestDbAvailable())(
        'the fact id sequence caches one value, so ids follow call order across sessions',
        async () => {
            const { rows } = await getServiceTestDb().execute<{ cache_size: string }>(
                sql`SELECT s.cache_size::text AS cache_size
                    FROM pg_sequences s
                    WHERE s.schemaname = 'public'
                      AND s.sequencename = pg_get_serial_sequence('public.integration_fact', 'id')::regclass::text`
            );
            expect(rows).toEqual([{ cache_size: '1' }]);
        }
    );
});

describe('AC-12: a repeated provider notification yields one payment.credited', () => {
    it.skipIf(!isServiceTestDbAvailable())(
        'notifying the same approved charge twice captures one covered_period INSERT',
        async () => {
            // Arrange
            const fixture = await paymentFixture();
            const { chargeId } = await fixture.provider.charge({
                authorizationId: fixture.started.authorizationId,
                amount: { amountMinor: 250000, currency: 'ARS' },
                reference: fixture.started.subscriptionId
            });
            const notify = () =>
                recordChargeFact(
                    { chargeId },
                    {
                        provider: fixture.provider,
                        clock: fixture.clock,
                        beforeCancelNotice: { beforeCancel: async () => 'SENT' as const },
                        coverageNotices: fixture.coverageNotices
                    }
                );

            // Act: the webhook arrives, then MercadoPago repeats it.
            await notify();
            await notify();

            // Assert
            const db = getServiceTestDb();
            const [payment] = await db
                .select({ id: payments.id })
                .from(payments)
                .where(eq(payments.providerFactId, chargeId));
            const periods = await db
                .select({ id: coveredPeriods.id })
                .from(coveredPeriods)
                .where(and(eq(coveredPeriods.paymentId, payment?.id ?? '')));
            expect(periods).toHaveLength(1);
            const creditId = periods[0]?.id ?? '';
            const facts = await factsOf({ tx: db, table: 'covered_period', rowId: creditId });
            expect(facts.map((fact) => fact.op)).toEqual(['INSERT']);
            const drafts = await translate({ tx: db, table: 'covered_period', rowId: creditId });
            expectValid(drafts);
            expect(drafts.map((draft) => draft.naturalKey)).toEqual([
                `payment.credited:${creditId}`
            ]);
            expect(drafts[0]?.data).toMatchObject({
                paymentId: payment?.id,
                source: 'card',
                sequence: 1,
                chargedAmountMinor: 250000
            });
        }
    );
});
