/**
 * HOS-2780 D-14 (principle): every date the CRM stores comes from a stored column,
 * never from the fact's capture instant, because the PR 5 backfill rebuilds events
 * from current rows. These cases cover the billing dates added after D-14's two
 * columns:
 *
 * - `payment.refunded` (`kind: 'refund'`): the envelope `occurredAt` is the refund's
 *   `executed_at`, like `data.executedAt`;
 * - `subscription.created`: `occurredAt` is the row's `created_at`; an INSERT fact
 *   without it is refused (`SUBSCRIPTION_WITHOUT_CREATION_INSTANT`);
 * - `payment.chargeback_reversed`: a reversal fact without `lifted_at` is refused
 *   (`CHARGEBACK_REVERSAL_WITHOUT_LIFT_INSTANT`) instead of being dated with the
 *   capture instant.
 */
import { describe, expect, it } from 'vitest';
import {
    IntegrationFactUndecidedError,
    translateReconciliationMarkFact,
    translateRefundFact,
    translateSubscriptionFact
} from '../../../../src/services/integration';
import {
    CREDIT_ID,
    type FakeBillingWorld,
    MONTHLY,
    OPTION_ID,
    PAYMENT_ID,
    PLAN_VERSION_ID,
    PRINCIPAL,
    SUBJECT,
    SUBSCRIPTION_ID,
    USER_ID
} from './billing-test-kit';
import { CAPTURED_AT, expectContractValid, fact, fakeReadPort } from './translator-test-kit';

const REFUND_ID = 'f1e2d3c4-b5a6-4978-8a6b-5c4d3e2f1a0b';
const MARK_ID = 'e2d3c4b5-a6f7-4a8b-9c0d-1e2f3a4b5c6d';
const FEB = '2027-02-01T03:00:00.000Z';
/** Stored instants, each deliberately different from {@link CAPTURED_AT}. */
const EXECUTED_AT = '2027-02-14T16:20:05.250Z';
const CREATED_AT = '2026-11-20T12:00:00.000Z';

const WORLD: FakeBillingWorld = {
    subscriptions: { [SUBSCRIPTION_ID]: PRINCIPAL },
    options: { [OPTION_ID]: MONTHLY },
    payments: {
        [PAYMENT_ID]: {
            id: PAYMENT_ID,
            subscriptionId: SUBSCRIPTION_ID,
            addonInstanceId: null,
            amount: 200000
        }
    },
    credits: {
        [PAYMENT_ID]: { id: CREDIT_ID, subscriptionId: SUBSCRIPTION_ID, periodStart: new Date(FEB) }
    },
    periodStarts: { [SUBSCRIPTION_ID]: [FEB] },
    markReasons: { [MARK_ID]: 'CONTRACARGO' },
    markPayments: { [MARK_ID]: [{ paymentId: PAYMENT_ID, manualPaymentId: null }] }
};

/** A subscription INSERT side, keys + watched columns as the trigger copies them. */
const SUBSCRIPTION_ROW = {
    id: SUBSCRIPTION_ID,
    user_id: USER_ID,
    vertical: 'accommodation',
    class: 'PRINCIPAL',
    payment_method: 'CARD',
    succeeds_id: null,
    cancellation_reason: null,
    service_ends_at: null,
    status: 'PENDING_AUTHORIZATION',
    plan_version_id: PLAN_VERSION_ID,
    billing_option_id: OPTION_ID,
    succeeded_by_id: null,
    succeeded_at: null,
    created_at: '2026-11-20T12:00:00+00:00'
};

const MARK_ROW = {
    id: MARK_ID,
    subscription_id: SUBSCRIPTION_ID,
    addon_instance_id: null,
    reason: 'CONTRACARGO',
    placed_at: '2027-02-12T10:00:00+00:00',
    lifted_at: null,
    chargeback_outcome: null
};

describe('payment.refunded (kind refund) occurredAt', () => {
    it('is the stored executed_at, the same instant as data.executedAt, never the capture instant', async () => {
        // Arrange
        const row = {
            id: REFUND_ID,
            payment_id: PAYMENT_ID,
            manual_payment_id: null,
            amount: 200000,
            status: 'PENDING',
            executed_at: null
        };

        // Act
        const drafts = await translateRefundFact({
            fact: fact({
                tableName: 'refund',
                rowId: REFUND_ID,
                op: 'UPDATE',
                old: row,
                next: { ...row, status: 'EXECUTED', executed_at: '2027-02-14T16:20:05.250+00:00' }
            }),
            read: fakeReadPort({ billing: WORLD })
        });

        // Assert
        expect(drafts).toHaveLength(1);
        const draft = expectContractValid(drafts[0]);
        expect(draft.occurredAt).toEqual(new Date(EXECUTED_AT));
        expect(draft.occurredAt).not.toEqual(CAPTURED_AT);
        expect(draft.data).toMatchObject({ executedAt: EXECUTED_AT, kind: 'refund' });
    });
});

describe('subscription.created occurredAt', () => {
    it('is the row created_at, never the capture instant', async () => {
        // Act
        const drafts = await translateSubscriptionFact({
            fact: fact({
                tableName: 'subscription',
                rowId: SUBSCRIPTION_ID,
                op: 'INSERT',
                next: SUBSCRIPTION_ROW
            }),
            read: fakeReadPort({ billing: WORLD })
        });

        // Assert
        expect(drafts).toHaveLength(1);
        const draft = expectContractValid(drafts[0]);
        expect(draft.type).toBe('subscription.created');
        expect(draft.subject).toEqual(SUBJECT);
        expect(draft.occurredAt).toEqual(new Date(CREATED_AT));
    });

    it('an INSERT fact without created_at is refused instead of dated with the capture instant', async () => {
        // Act
        const attempt = translateSubscriptionFact({
            fact: fact({
                tableName: 'subscription',
                rowId: SUBSCRIPTION_ID,
                op: 'INSERT',
                next: { ...SUBSCRIPTION_ROW, created_at: null }
            }),
            read: fakeReadPort({ billing: WORLD })
        });

        // Assert
        await expect(attempt).rejects.toBeInstanceOf(IntegrationFactUndecidedError);
        await expect(attempt).rejects.toMatchObject({
            code: 'SUBSCRIPTION_WITHOUT_CREATION_INSTANT'
        });
    });
});

describe('payment.chargeback_reversed reversedAt', () => {
    it('a REVERSED fact without lifted_at is refused instead of dated with the capture instant', async () => {
        // Act
        const attempt = translateReconciliationMarkFact({
            fact: fact({
                tableName: 'reconciliation_mark',
                rowId: MARK_ID,
                op: 'UPDATE',
                old: MARK_ROW,
                next: { ...MARK_ROW, chargeback_outcome: 'REVERSED' }
            }),
            read: fakeReadPort({ billing: WORLD })
        });

        // Assert
        await expect(attempt).rejects.toBeInstanceOf(IntegrationFactUndecidedError);
        await expect(attempt).rejects.toMatchObject({
            code: 'CHARGEBACK_REVERSAL_WITHOUT_LIFT_INSTANT'
        });
    });
});
