/**
 * HOS-2780 spec 7.13, owner decision 2026-12-05: a refund or `CONTRACARGO`
 * chargeback of a payment that never had a covered period is EMITTED, with
 * `creditId`, `subscriptionId`, `chainId` and `sequence` null only when the thing
 * they name does not exist. A `LAPIDA` payment has no owner and stays refused.
 */
import { describe, expect, it } from 'vitest';
import {
    translateReconciliationMarkFact,
    translateReconciliationMarkPaymentFact,
    translateRefundFact
} from '../../../../src/services/integration';
import {
    ADDON_INSTANCE_ID,
    type FakeBillingWorld,
    MANUAL_PAYMENT_ID,
    MONTHLY,
    OPTION_ID,
    PAYMENT_ID,
    PRINCIPAL,
    SUBJECT,
    SUBSCRIPTION_ID,
    SUCCESSOR_ID,
    USER_ID
} from './billing-test-kit';
import { expectContractValid, fact, fakeReadPort } from './translator-test-kit';

/** The execution instant the refund row stores; deliberately not the capture instant (D-14). */
const EXECUTED_AT = new Date('2027-02-14T16:20:05.250Z');

const REFUND_ID = 'f1e2d3c4-b5a6-4978-8a6b-5c4d3e2f1a0b';
const MARK_ID = 'e2d3c4b5-a6f7-4a8b-9c0d-1e2f3a4b5c6d';
const ADDON_PAYMENT_ID = '9fd6e7f8-091a-4b2c-8d3e-4f5a6b7c8d9e';
const TOMBSTONE_ID = 'aa07f809-1a2b-4c3d-8e4f-5a6b7c8d9e0f';
const TOMBSTONE_PAYMENT_ID = 'bb18091a-2b3c-4d4e-9f5a-6b7c8d9e0f1a';
const PLACED_AT = '2027-02-12T10:00:00.000Z';
const LIFTED_AT = '2027-03-02T09:30:00.000Z';

/**
 * No covered period anywhere. The duplicate charge belongs to the successor of a
 * closed succession (chain root = {@link SUBSCRIPTION_ID}); the addon payment to a
 * one-time instance; the tombstone payment to a `LAPIDA`.
 */
const WORLD: FakeBillingWorld = {
    subscriptions: {
        [SUBSCRIPTION_ID]: PRINCIPAL,
        [SUCCESSOR_ID]: { ...PRINCIPAL, id: SUCCESSOR_ID },
        [TOMBSTONE_ID]: {
            id: TOMBSTONE_ID,
            userId: null,
            vertical: null,
            class: 'LAPIDA',
            paymentMethod: null,
            planVersionId: null,
            billingOptionId: null,
            agreementVersionId: null
        }
    },
    chains: {
        [SUCCESSOR_ID]: { rootId: SUBSCRIPTION_ID, memberIds: [SUBSCRIPTION_ID, SUCCESSOR_ID] }
    },
    options: { [OPTION_ID]: MONTHLY },
    payments: {
        [PAYMENT_ID]: {
            id: PAYMENT_ID,
            subscriptionId: SUCCESSOR_ID,
            addonInstanceId: null,
            amount: 250000
        },
        [ADDON_PAYMENT_ID]: {
            id: ADDON_PAYMENT_ID,
            subscriptionId: null,
            addonInstanceId: ADDON_INSTANCE_ID,
            amount: 90000
        },
        [TOMBSTONE_PAYMENT_ID]: {
            id: TOMBSTONE_PAYMENT_ID,
            subscriptionId: TOMBSTONE_ID,
            addonInstanceId: null,
            amount: 120000
        }
    },
    manualPayments: {
        [MANUAL_PAYMENT_ID]: {
            subscriptionId: SUBSCRIPTION_ID,
            periodStart: new Date('2027-02-01T03:00:00.000Z')
        }
    },
    addonInstances: { [ADDON_INSTANCE_ID]: { userId: USER_ID, vertical: 'venue' } }
};

function executedRefund(payment: {
    readonly paymentId?: string | null;
    readonly manualPaymentId?: string | null;
    readonly amount: number;
}) {
    return fact({
        tableName: 'refund',
        rowId: REFUND_ID,
        op: 'INSERT',
        next: {
            id: REFUND_ID,
            payment_id: payment.paymentId ?? null,
            manual_payment_id: payment.manualPaymentId ?? null,
            amount: payment.amount,
            status: 'EXECUTED',
            executed_at: '2027-02-14T16:20:05.250+00:00'
        }
    });
}

function markRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        id: MARK_ID,
        subscription_id: null,
        addon_instance_id: ADDON_INSTANCE_ID,
        reason: 'CONTRACARGO',
        placed_at: '2027-02-12T10:00:00+00:00',
        lifted_at: null,
        chargeback_outcome: null,
        ...overrides
    };
}

const opened = fact({
    tableName: 'reconciliation_mark',
    rowId: MARK_ID,
    op: 'INSERT',
    next: markRow()
});
const reversed = fact({
    tableName: 'reconciliation_mark',
    rowId: MARK_ID,
    op: 'UPDATE',
    old: markRow(),
    next: markRow({ chargeback_outcome: 'REVERSED', lifted_at: '2027-03-02T09:30:00+00:00' })
});

/** The world with the mark's payment hung on it (a subscription mark). */
function markWorld(paymentId: string): FakeBillingWorld {
    return {
        ...WORLD,
        markReasons: { [MARK_ID]: 'CONTRACARGO' },
        markPayments: { [MARK_ID]: [{ paymentId, manualPaymentId: null }] }
    };
}

/** The world with the mark's payment named only by its opening event (the addon path). */
function addonMarkWorld(paymentId: string): FakeBillingWorld {
    return {
        ...WORLD,
        markReasons: { [MARK_ID]: 'CONTRACARGO' },
        markOpenedPayments: { [MARK_ID]: { paymentId, manualPaymentId: null } }
    };
}

/** The INSERT fact of `paymentId` hung on the mark at {@link PLACED_AT}. */
function hungPayment(paymentId: string) {
    return fact({
        tableName: 'reconciliation_mark_payment',
        rowId: 'dd29a1b2-3c4d-4e5f-8a6b-7c8d9e0f1a2b',
        op: 'INSERT',
        next: {
            id: 'dd29a1b2-3c4d-4e5f-8a6b-7c8d9e0f1a2b',
            mark_id: MARK_ID,
            payment_id: paymentId,
            manual_payment_id: null,
            hung_at: '2027-02-12T10:00:00+00:00'
        }
    });
}

describe('translateRefundFact: payment without a covered period', () => {
    it('a duplicate charge of a subscription keeps subscriptionId and chainId, nulls creditId and sequence', async () => {
        // Act
        const drafts = await translateRefundFact({
            fact: executedRefund({ paymentId: PAYMENT_ID, amount: 100000 }),
            read: fakeReadPort({ billing: WORLD })
        });

        // Assert
        expect(drafts).toHaveLength(1);
        expect(expectContractValid(drafts[0])).toEqual({
            type: 'payment.refunded',
            occurredAt: EXECUTED_AT,
            subject: SUBJECT,
            naturalKey: `payment.refunded:${REFUND_ID}`,
            data: {
                creditId: null,
                paymentId: PAYMENT_ID,
                manualPaymentId: null,
                refundId: REFUND_ID,
                subscriptionId: SUCCESSOR_ID,
                chainId: SUBSCRIPTION_ID,
                sequence: null,
                kind: 'refund',
                amountMinor: 100000,
                partial: true,
                executedAt: EXECUTED_AT.toISOString(),
                currency: 'ARS'
            }
        });
    });

    it('an uncredited manual payment is priced by its own period and keeps its subscription', async () => {
        const drafts = await translateRefundFact({
            fact: executedRefund({ manualPaymentId: MANUAL_PAYMENT_ID, amount: 250000 }),
            read: fakeReadPort({ billing: WORLD })
        });
        expect(expectContractValid(drafts[0])).toEqual({
            type: 'payment.refunded',
            occurredAt: EXECUTED_AT,
            subject: SUBJECT,
            naturalKey: `payment.refunded:${REFUND_ID}`,
            data: {
                creditId: null,
                paymentId: null,
                manualPaymentId: MANUAL_PAYMENT_ID,
                refundId: REFUND_ID,
                subscriptionId: SUBSCRIPTION_ID,
                chainId: SUBSCRIPTION_ID,
                sequence: null,
                kind: 'refund',
                amountMinor: 250000,
                partial: false,
                executedAt: EXECUTED_AT.toISOString(),
                currency: 'ARS'
            }
        });
    });

    it('a one-time addon instance payment nulls the four fields; subject is the owner and the vertical', async () => {
        const drafts = await translateRefundFact({
            fact: executedRefund({ paymentId: ADDON_PAYMENT_ID, amount: 90000 }),
            read: fakeReadPort({ billing: WORLD })
        });
        expect(expectContractValid(drafts[0])).toEqual({
            type: 'payment.refunded',
            occurredAt: EXECUTED_AT,
            subject: { userId: USER_ID, vertical: 'venue' },
            naturalKey: `payment.refunded:${REFUND_ID}`,
            data: {
                creditId: null,
                paymentId: ADDON_PAYMENT_ID,
                manualPaymentId: null,
                refundId: REFUND_ID,
                subscriptionId: null,
                chainId: null,
                sequence: null,
                kind: 'refund',
                amountMinor: 90000,
                partial: false,
                executedAt: EXECUTED_AT.toISOString(),
                currency: 'ARS'
            }
        });
    });

    it('an addon instance whose vertical cannot be derived carries vertical null, still contract-valid', async () => {
        const world: FakeBillingWorld = {
            ...WORLD,
            addonInstances: { [ADDON_INSTANCE_ID]: { userId: USER_ID, vertical: null } }
        };
        const drafts = await translateRefundFact({
            fact: executedRefund({ paymentId: ADDON_PAYMENT_ID, amount: 90000 }),
            read: fakeReadPort({ billing: world })
        });
        expect(expectContractValid(drafts[0]).subject).toEqual({ userId: USER_ID, vertical: null });
    });

    it('a LAPIDA payment has no owner: the fact stays refused (PAYMENT_WITHOUT_OWNER)', async () => {
        await expect(
            translateRefundFact({
                fact: executedRefund({ paymentId: TOMBSTONE_PAYMENT_ID, amount: 120000 }),
                read: fakeReadPort({ billing: WORLD })
            })
        ).rejects.toMatchObject({
            name: 'IntegrationFactUndecidedError',
            code: 'PAYMENT_WITHOUT_OWNER'
        });
    });
});

describe('translateReconciliationMarkFact: payment without a covered period', () => {
    it('CONTRACARGO on a one-time addon instance → payment.refunded chargeback with the four fields null', async () => {
        // Act
        const drafts = await translateReconciliationMarkFact({
            fact: opened,
            read: fakeReadPort({ billing: addonMarkWorld(ADDON_PAYMENT_ID) })
        });

        // Assert
        expect(expectContractValid(drafts[0])).toEqual({
            type: 'payment.refunded',
            occurredAt: new Date(PLACED_AT),
            subject: { userId: USER_ID, vertical: 'venue' },
            naturalKey: `payment.refunded:chargeback:${MARK_ID}:payment:${ADDON_PAYMENT_ID}`,
            data: {
                creditId: null,
                paymentId: ADDON_PAYMENT_ID,
                manualPaymentId: null,
                refundId: null,
                subscriptionId: null,
                chainId: null,
                sequence: null,
                kind: 'chargeback',
                amountMinor: 90000,
                partial: false,
                executedAt: PLACED_AT,
                currency: 'ARS'
            }
        });
    });

    it('REVERSED on a one-time addon instance → payment.chargeback_reversed with the four fields null', async () => {
        const drafts = await translateReconciliationMarkFact({
            fact: reversed,
            read: fakeReadPort({ billing: addonMarkWorld(ADDON_PAYMENT_ID) })
        });
        expect(expectContractValid(drafts[0])).toEqual({
            type: 'payment.chargeback_reversed',
            occurredAt: new Date(LIFTED_AT),
            subject: { userId: USER_ID, vertical: 'venue' },
            naturalKey: `payment.chargeback_reversed:${MARK_ID}:payment:${ADDON_PAYMENT_ID}`,
            data: {
                creditId: null,
                markId: MARK_ID,
                paymentId: ADDON_PAYMENT_ID,
                manualPaymentId: null,
                subscriptionId: null,
                chainId: null,
                sequence: null,
                amountMinor: 90000,
                reversedAt: LIFTED_AT,
                currency: 'ARS'
            }
        });
    });

    it('CONTRACARGO on an uncredited subscription payment keeps subscriptionId and chainId', async () => {
        const drafts = await translateReconciliationMarkPaymentFact({
            fact: hungPayment(PAYMENT_ID),
            read: fakeReadPort({ billing: markWorld(PAYMENT_ID) })
        });
        expect(expectContractValid(drafts[0])).toEqual({
            type: 'payment.refunded',
            occurredAt: new Date(PLACED_AT),
            subject: SUBJECT,
            naturalKey: `payment.refunded:chargeback:${MARK_ID}:payment:${PAYMENT_ID}`,
            data: {
                creditId: null,
                paymentId: PAYMENT_ID,
                manualPaymentId: null,
                refundId: null,
                subscriptionId: SUCCESSOR_ID,
                chainId: SUBSCRIPTION_ID,
                sequence: null,
                kind: 'chargeback',
                amountMinor: 250000,
                partial: false,
                executedAt: PLACED_AT,
                currency: 'ARS'
            }
        });
    });

    it('REVERSED on an uncredited subscription payment keeps subscriptionId and chainId', async () => {
        const drafts = await translateReconciliationMarkFact({
            fact: fact({
                tableName: 'reconciliation_mark',
                rowId: MARK_ID,
                op: 'UPDATE',
                old: markRow({ subscription_id: SUCCESSOR_ID, addon_instance_id: null }),
                next: markRow({
                    subscription_id: SUCCESSOR_ID,
                    addon_instance_id: null,
                    chargeback_outcome: 'REVERSED',
                    lifted_at: '2027-03-02T09:30:00+00:00'
                })
            }),
            read: fakeReadPort({ billing: markWorld(PAYMENT_ID) })
        });
        expect(expectContractValid(drafts[0])).toEqual({
            type: 'payment.chargeback_reversed',
            occurredAt: new Date(LIFTED_AT),
            subject: SUBJECT,
            naturalKey: `payment.chargeback_reversed:${MARK_ID}:payment:${PAYMENT_ID}`,
            data: {
                creditId: null,
                markId: MARK_ID,
                paymentId: PAYMENT_ID,
                manualPaymentId: null,
                subscriptionId: SUCCESSOR_ID,
                chainId: SUBSCRIPTION_ID,
                sequence: null,
                amountMinor: 250000,
                reversedAt: LIFTED_AT,
                currency: 'ARS'
            }
        });
    });

    it('a CONTRACARGO mark on a LAPIDA payment stays refused (PAYMENT_WITHOUT_OWNER)', async () => {
        await expect(
            translateReconciliationMarkPaymentFact({
                fact: hungPayment(TOMBSTONE_PAYMENT_ID),
                read: fakeReadPort({ billing: markWorld(TOMBSTONE_PAYMENT_ID) })
            })
        ).rejects.toMatchObject({ code: 'PAYMENT_WITHOUT_OWNER' });
    });

    it('a CONTRACARGO addon mark with neither a hung nor a named payment stays refused (CHARGEBACK_WITHOUT_PAYMENT)', async () => {
        await expect(
            translateReconciliationMarkFact({
                fact: opened,
                read: fakeReadPort({ billing: WORLD })
            })
        ).rejects.toMatchObject({
            name: 'IntegrationFactUndecidedError',
            code: 'CHARGEBACK_WITHOUT_PAYMENT'
        });
    });
});
