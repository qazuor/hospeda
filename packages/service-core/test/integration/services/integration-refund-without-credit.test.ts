/**
 * HOS-2780 spec 7.13 (owner decision 2026-12-05) against PostgreSQL: a refund of a
 * payment that never credited a covered period is emitted through the PRODUCTION
 * read port, with null only for what does not exist.
 *
 * - A duplicate charge of a subscription keeps `subscriptionId` and `chainId`; the
 *   production `readPayment` / `readCreditOfPayment` see no credit.
 * - A one-time addon instance payment (`payment.addon_instance_id`) has no
 *   subscription; the subject is the instance owner and the product's only
 *   compatible vertical (`readAddonInstanceSubject` over `readAddonFactSnapshot`).
 * - A `CONTRACARGO` mark on that instance opened as `markAddonPaymentChargeback`
 *   opens it (no payment hung, `payment.id` only in the opening event) still finds
 *   its payment (`readMarkOpenedEventPaymentId`).
 *
 * Every test runs in a rolled-back transaction and translates its own facts.
 */
import { type DrizzleClient, sql } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';
import { openReconciliationMark } from '../../../src/services/billing/reconciliation/open-reconciliation-mark.service.js';
import {
    closeServiceTestPool,
    isServiceTestDbAvailable,
    withServiceTestTransaction
} from './helpers';
import { expectValid, insertPlan, insertUser, translate } from './integration-translators.kit';
import {
    seedCoverageAddon,
    seedCoverageAddonInstance,
    seedCoverageAddonProduct
} from './support/coverage-fixtures';

afterAll(closeServiceTestPool);

/** Inserts a SUCCEEDED provider payment of a subscription or an addon instance. */
async function insertPayment(input: {
    readonly tx: DrizzleClient;
    readonly subscriptionId: string | null;
    readonly addonInstanceId: string | null;
    readonly amount: number;
}): Promise<string> {
    const result = await input.tx.execute<{ id: string }>(
        sql`INSERT INTO payment (subscription_id, addon_instance_id, amount, currency, status, provider, provider_fact_id, fact_at)
            VALUES (${input.subscriptionId}, ${input.addonInstanceId}, ${input.amount}, 'ARS', 'SUCCEEDED',
                    'fake', ${crypto.randomUUID()}, now())
            RETURNING id`
    );
    return String(result.rows[0]?.id);
}

/** Inserts a refund born EXECUTED (the RF4 settle path); returns its id. */
async function insertExecutedRefund(input: {
    readonly tx: DrizzleClient;
    readonly paymentId: string;
    readonly amount: number;
}): Promise<string> {
    const result = await input.tx.execute<{ id: string }>(
        sql`INSERT INTO refund (payment_id, amount, reason, status, executed_via, executed_at)
            VALUES (${input.paymentId}, ${input.amount}, 'test', 'EXECUTED', 'PROVIDER', now())
            RETURNING id`
    );
    return String(result.rows[0]?.id);
}

/** A USER-scoped one-time instance of a `venue`-only product and its 10 000 payment. */
async function insertAddonPayment(tx: DrizzleClient) {
    const ownerId = await insertUser(tx);
    const { addonId, versionIds } = await seedCoverageAddon(tx, {
        versions: [{ validity: 'FIXED_DAYS', scopeType: 'USER' }]
    });
    const addonVersionId = String(versionIds[0]);
    const { productId } = await seedCoverageAddonProduct(tx, {
        addonId,
        versionId: addonVersionId,
        compatibleVerticals: ['venue']
    });
    const { instanceId } = await seedCoverageAddonInstance(tx, {
        productId,
        addonVersionId,
        ownerId
    });
    const paymentId = await insertPayment({
        tx,
        subscriptionId: null,
        addonInstanceId: instanceId,
        amount: 10000
    });
    return { ownerId, instanceId, paymentId };
}

describe('spec 7.13: refunds of payments without a covered period are emitted', () => {
    it.skipIf(!isServiceTestDbAvailable())(
        'a duplicate charge of a subscription: creditId and sequence null, subscription and chain kept',
        async () => {
            await withServiceTestTransaction(async (tx) => {
                // Arrange
                const userId = await insertUser(tx);
                const { planVersionId, billingOptionId } = await insertPlan(tx);
                const inserted = await tx.execute<{ id: string }>(
                    sql`INSERT INTO subscription (user_id, vertical, payment_method, status, class, plan_version_id, billing_option_id)
                        VALUES (${userId}, 'accommodation', 'CARD', 'ACTIVE', 'PRINCIPAL', ${planVersionId}, ${billingOptionId})
                        RETURNING id`
                );
                const subscriptionId = String(inserted.rows[0]?.id);
                const paymentId = await insertPayment({
                    tx,
                    subscriptionId,
                    addonInstanceId: null,
                    amount: 150000
                });
                const refundId = await insertExecutedRefund({ tx, paymentId, amount: 150000 });

                // Act
                const drafts = await translate({ tx, table: 'refund', rowId: refundId });

                // Assert
                expectValid(drafts);
                expect(drafts).toHaveLength(1);
                expect(drafts[0]?.subject).toEqual({ userId, vertical: 'accommodation' });
                expect(drafts[0]?.data).toEqual({
                    creditId: null,
                    paymentId,
                    manualPaymentId: null,
                    refundId,
                    subscriptionId,
                    chainId: subscriptionId,
                    sequence: null,
                    kind: 'refund',
                    amountMinor: 150000,
                    partial: false,
                    executedAt: drafts[0]?.occurredAt.toISOString(),
                    currency: 'ARS'
                });
            });
        }
    );

    it.skipIf(!isServiceTestDbAvailable())(
        'a one-time addon instance payment: the four fields null, subject = owner + only compatible vertical',
        async () => {
            await withServiceTestTransaction(async (tx) => {
                // Arrange
                const { ownerId, paymentId } = await insertAddonPayment(tx);
                const refundId = await insertExecutedRefund({ tx, paymentId, amount: 4000 });

                // Act
                const drafts = await translate({ tx, table: 'refund', rowId: refundId });

                // Assert
                expectValid(drafts);
                expect(drafts[0]?.subject).toEqual({ userId: ownerId, vertical: 'venue' });
                expect(drafts[0]?.data).toMatchObject({
                    creditId: null,
                    paymentId,
                    subscriptionId: null,
                    chainId: null,
                    sequence: null,
                    amountMinor: 4000,
                    partial: true
                });
            });
        }
    );

    it.skipIf(!isServiceTestDbAvailable())(
        'a CONTRACARGO on the instance with no hung payment takes it from the opening event',
        async () => {
            await withServiceTestTransaction(async (tx) => {
                // Arrange: opened the way markAddonPaymentChargeback opens it.
                const { ownerId, instanceId, paymentId } = await insertAddonPayment(tx);
                const { mark } = await openReconciliationMark({
                    subject: { kind: 'ADDON_INSTANCE', addonInstanceId: instanceId },
                    reason: 'CONTRACARGO',
                    actor: { type: 'provider' },
                    correlationId: crypto.randomUUID(),
                    detail: [{ field: 'payment.id', new: paymentId }],
                    tx
                });

                // Act
                const drafts = await translate({
                    tx,
                    table: 'reconciliation_mark',
                    rowId: mark.id
                });

                // Assert
                expectValid(drafts);
                expect(drafts.map((draft) => draft.naturalKey)).toEqual([
                    `payment.refunded:chargeback:${mark.id}:payment:${paymentId}`
                ]);
                expect(drafts[0]?.subject).toEqual({ userId: ownerId, vertical: 'venue' });
                expect(drafts[0]?.data).toMatchObject({
                    creditId: null,
                    paymentId,
                    subscriptionId: null,
                    chainId: null,
                    sequence: null,
                    kind: 'chargeback',
                    amountMinor: 10000
                });
            });
        }
    );
});
