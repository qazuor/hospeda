/**
 * HOS-2780 AC-6 (refund and reconciliation_mark rows of the 7.3 table) and the
 * event half of AC-13b: refunds and chargebacks of a credited payment become
 * `payment.refunded`, a reversed chargeback becomes `payment.chargeback_reversed`.
 * Payments without a covered period: `translate-refund-and-mark-without-credit.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import {
    IntegrationFactUndecidedError,
    translateReconciliationMarkFact,
    translateReconciliationMarkPaymentFact,
    translateRefundFact
} from '../../../../src/services/integration';
import {
    CREDIT_ID,
    type FakeBillingWorld,
    MANUAL_PAYMENT_ID,
    MONTHLY,
    OPTION_ID,
    PAYMENT_ID,
    PRINCIPAL,
    SUBJECT,
    SUBSCRIPTION_ID
} from './billing-test-kit';
import { CAPTURED_AT, expectContractValid, fact, fakeReadPort } from './translator-test-kit';

const REFUND_ID = 'f1e2d3c4-b5a6-4978-8a6b-5c4d3e2f1a0b';
const MARK_ID = 'e2d3c4b5-a6f7-4a8b-9c0d-1e2f3a4b5c6d';
const MARK_PAYMENT_ID = 'c4b5a6f7-e8d9-4c0b-8a1f-2e3d4c5b6a70';
const HUNG_AT = '2027-02-12T10:00:00.250Z';
const FEB = '2027-02-01T03:00:00.000Z';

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
    manualPayments: {
        [MANUAL_PAYMENT_ID]: { subscriptionId: SUBSCRIPTION_ID, periodStart: new Date(FEB) }
    },
    credits: {
        [PAYMENT_ID]: {
            id: CREDIT_ID,
            subscriptionId: SUBSCRIPTION_ID,
            periodStart: new Date(FEB)
        },
        [MANUAL_PAYMENT_ID]: {
            id: CREDIT_ID,
            subscriptionId: SUBSCRIPTION_ID,
            periodStart: new Date(FEB)
        }
    },
    periodStarts: { [SUBSCRIPTION_ID]: ['2027-01-01T03:00:00.000Z', FEB] },
    markReasons: { [MARK_ID]: 'CONTRACARGO' },
    markPayments: { [MARK_ID]: [{ paymentId: PAYMENT_ID, manualPaymentId: null }] }
};

/** The execution instant the refund row stores; deliberately not the capture instant (D-14). */
const EXECUTED_AT = new Date('2027-02-14T16:20:05.250Z');

/** A refund fact side; an `EXECUTED` one carries its `executed_at`, as the CHECK requires. */
function refundRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        id: REFUND_ID,
        payment_id: PAYMENT_ID,
        manual_payment_id: null,
        amount: 200000,
        status: 'PENDING',
        executed_at: overrides.status === 'EXECUTED' ? '2027-02-14T16:20:05.250+00:00' : null,
        ...overrides
    };
}

function markRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        id: MARK_ID,
        subscription_id: SUBSCRIPTION_ID,
        addon_instance_id: null,
        reason: 'CONTRACARGO',
        placed_at: '2027-02-12T10:00:00+00:00',
        lifted_at: null,
        chargeback_outcome: null,
        ...overrides
    };
}

describe('translateRefundFact', () => {
    it('PENDING → EXECUTED → payment.refunded kind refund, full amount not partial', async () => {
        // Act
        const drafts = await translateRefundFact({
            fact: fact({
                tableName: 'refund',
                rowId: REFUND_ID,
                op: 'UPDATE',
                old: refundRow(),
                next: refundRow({ status: 'EXECUTED' })
            }),
            read: fakeReadPort({ billing: WORLD })
        });

        // Assert
        expect(drafts).toHaveLength(1);
        expect(expectContractValid(drafts[0])).toEqual({
            type: 'payment.refunded',
            occurredAt: CAPTURED_AT,
            subject: SUBJECT,
            naturalKey: `payment.refunded:${REFUND_ID}`,
            data: {
                creditId: CREDIT_ID,
                paymentId: PAYMENT_ID,
                manualPaymentId: null,
                refundId: REFUND_ID,
                subscriptionId: SUBSCRIPTION_ID,
                chainId: SUBSCRIPTION_ID,
                sequence: 2,
                kind: 'refund',
                amountMinor: 200000,
                partial: false,
                executedAt: EXECUTED_AT.toISOString(),
                currency: 'ARS'
            }
        });
    });

    it('an INSERT born EXECUTED (settled external refund) emits, partial when below the payment', async () => {
        const drafts = await translateRefundFact({
            fact: fact({
                tableName: 'refund',
                rowId: REFUND_ID,
                op: 'INSERT',
                next: refundRow({ status: 'EXECUTED', amount: 50000 })
            }),
            read: fakeReadPort({ billing: WORLD })
        });
        expect(expectContractValid(drafts[0]).data).toMatchObject({
            amountMinor: 50000,
            partial: true
        });
    });

    it('a manual payment refund compares against the anchored option amount', async () => {
        const drafts = await translateRefundFact({
            fact: fact({
                tableName: 'refund',
                rowId: REFUND_ID,
                op: 'INSERT',
                next: refundRow({
                    status: 'EXECUTED',
                    payment_id: null,
                    manual_payment_id: MANUAL_PAYMENT_ID,
                    amount: 250000
                })
            }),
            read: fakeReadPort({ billing: WORLD })
        });
        expect(expectContractValid(drafts[0]).data).toMatchObject({
            paymentId: null,
            manualPaymentId: MANUAL_PAYMENT_ID,
            partial: false
        });
    });

    it('an EXECUTED refund without executed_at fails the fact instead of dating it with the capture instant', async () => {
        // Arrange: the CHECK makes this impossible in the database; the translator still refuses.
        const attempt = translateRefundFact({
            fact: fact({
                tableName: 'refund',
                rowId: REFUND_ID,
                op: 'UPDATE',
                old: refundRow(),
                next: refundRow({ status: 'EXECUTED', executed_at: null })
            }),
            read: fakeReadPort({ billing: WORLD })
        });

        // Assert
        await expect(attempt).rejects.toBeInstanceOf(IntegrationFactUndecidedError);
        await expect(attempt).rejects.toMatchObject({ code: 'REFUND_WITHOUT_EXECUTION_INSTANT' });
    });

    it.each([
        ['INSERT PENDING', 'INSERT', null, 'PENDING'],
        ['PENDING → FAILED', 'UPDATE', 'PENDING', 'FAILED'],
        ['EXECUTED → EXECUTED', 'UPDATE', 'EXECUTED', 'EXECUTED']
    ] as const)('%s → nothing', async (_label, op, from, to) => {
        const drafts = await translateRefundFact({
            fact: fact({
                tableName: 'refund',
                rowId: REFUND_ID,
                op,
                old: from ? refundRow({ status: from }) : null,
                next: refundRow({ status: to })
            }),
            read: fakeReadPort({ billing: WORLD })
        });
        expect(drafts).toEqual([]);
    });
});

describe('translateReconciliationMarkFact (D-6, AC-13b event half)', () => {
    it('INSERT of a CONTRACARGO mark on a subscription → nothing: its hung payment emits', async () => {
        // Act
        const drafts = await translateReconciliationMarkFact({
            fact: fact({
                tableName: 'reconciliation_mark',
                rowId: MARK_ID,
                op: 'INSERT',
                next: markRow()
            }),
            read: fakeReadPort({ billing: WORLD })
        });

        // Assert
        expect(drafts).toEqual([]);
    });

    it('the payment hung on a CONTRACARGO mark → payment.refunded kind chargeback at hung_at', async () => {
        // Act
        const drafts = await translateReconciliationMarkPaymentFact({
            fact: fact({
                tableName: 'reconciliation_mark_payment',
                rowId: MARK_PAYMENT_ID,
                op: 'INSERT',
                next: {
                    id: MARK_PAYMENT_ID,
                    mark_id: MARK_ID,
                    payment_id: PAYMENT_ID,
                    manual_payment_id: null,
                    hung_at: '2027-02-12T10:00:00.25+00:00'
                }
            }),
            read: fakeReadPort({ billing: WORLD })
        });

        // Assert
        expect(drafts).toHaveLength(1);
        expect(expectContractValid(drafts[0])).toEqual({
            type: 'payment.refunded',
            occurredAt: new Date(HUNG_AT),
            subject: SUBJECT,
            naturalKey: `payment.refunded:chargeback:${MARK_ID}:payment:${PAYMENT_ID}`,
            data: {
                creditId: CREDIT_ID,
                paymentId: PAYMENT_ID,
                manualPaymentId: null,
                refundId: null,
                subscriptionId: SUBSCRIPTION_ID,
                chainId: SUBSCRIPTION_ID,
                sequence: 2,
                kind: 'chargeback',
                amountMinor: 200000,
                partial: false,
                executedAt: HUNG_AT,
                currency: 'ARS'
            }
        });
    });

    it('outcome REVERSED → payment.chargeback_reversed at lifted_at', async () => {
        // Arrange
        const old = markRow();
        const next = markRow({
            chargeback_outcome: 'REVERSED',
            lifted_at: '2027-03-02T09:30:00+00:00'
        });

        // Act
        const drafts = await translateReconciliationMarkFact({
            fact: fact({
                tableName: 'reconciliation_mark',
                rowId: MARK_ID,
                op: 'UPDATE',
                old,
                next
            }),
            read: fakeReadPort({ billing: WORLD })
        });

        // Assert
        expect(expectContractValid(drafts[0])).toEqual({
            type: 'payment.chargeback_reversed',
            occurredAt: new Date('2027-03-02T09:30:00.000Z'),
            subject: SUBJECT,
            naturalKey: `payment.chargeback_reversed:${MARK_ID}:payment:${PAYMENT_ID}`,
            data: {
                creditId: CREDIT_ID,
                markId: MARK_ID,
                paymentId: PAYMENT_ID,
                manualPaymentId: null,
                subscriptionId: SUBSCRIPTION_ID,
                chainId: SUBSCRIPTION_ID,
                sequence: 2,
                amountMinor: 200000,
                reversedAt: '2027-03-02T09:30:00.000Z',
                currency: 'ARS'
            }
        });
    });

    it('outcome UPHELD → nothing (the chargeback already counted)', async () => {
        const drafts = await translateReconciliationMarkFact({
            fact: fact({
                tableName: 'reconciliation_mark',
                rowId: MARK_ID,
                op: 'UPDATE',
                old: markRow(),
                next: markRow({
                    chargeback_outcome: 'UPHELD',
                    lifted_at: '2027-03-02T09:30:00+00:00'
                })
            }),
            read: fakeReadPort({ billing: WORLD })
        });
        expect(drafts).toEqual([]);
    });

    it('a mark of any other reason → nothing', async () => {
        const drafts = await translateReconciliationMarkFact({
            fact: fact({
                tableName: 'reconciliation_mark',
                rowId: MARK_ID,
                op: 'INSERT',
                next: markRow({ reason: 'COBRO_DUPLICADO' })
            }),
            read: fakeReadPort({ billing: WORLD })
        });
        expect(drafts).toEqual([]);
    });
});
