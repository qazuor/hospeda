/**
 * HOS-2780 owner decision (2026-12-05): one chargeback event per charged-back payment.
 * An open `CONTRACARGO` mark ACCUMULATES a second chargeback by hanging one more
 * `reconciliation_mark_payment` row (`openReconciliationMark`), so each hung row emits
 * its own `payment.refunded` and a reversal emits one `payment.chargeback_reversed` per
 * payment. The mark's INSERT emits only for the one-time addon path, which hangs none.
 */
import { describe, expect, it } from 'vitest';
import {
    type IntegrationEventDraft,
    type IntegrationFact,
    translateReconciliationMarkFact,
    translateReconciliationMarkPaymentFact
} from '../../../../src/services/integration';
import {
    ADDON_INSTANCE_ID,
    CREDIT_ID,
    type FakeBillingWorld,
    MANUAL_PAYMENT_ID,
    MONTHLY,
    OPTION_ID,
    PAYMENT_ID,
    PRINCIPAL,
    SUBJECT,
    SUBSCRIPTION_ID,
    USER_ID
} from './billing-test-kit';
import { expectContractValid, fact, fakeReadPort } from './translator-test-kit';

const MARK_ID = 'e2d3c4b5-a6f7-4a8b-9c0d-1e2f3a4b5c6d';
const FIRST_ROW_ID = '11a2b3c4-d5e6-4f70-8a1b-2c3d4e5f6a7b';
const SECOND_ROW_ID = '22b3c4d5-e6f7-4a81-9b2c-3d4e5f6a7b8c';
const MANUAL_CREDIT_ID = '33c4d5e6-f7a8-4b92-8c3d-4e5f6a7b8c9d';
const ADDON_PAYMENT_ID = '9fd6e7f8-091a-4b2c-8d3e-4f5a6b7c8d9e';
const PLACED_AT = '2027-02-12T10:00:00.000Z';
const SECOND_HUNG_AT = '2027-03-14T08:15:00.000Z';
const LIFTED_AT = '2027-04-02T09:30:00.000Z';

const PROVIDER_PAYMENT = { paymentId: PAYMENT_ID, manualPaymentId: null } as const;
const MANUAL_PAYMENT = { paymentId: null, manualPaymentId: MANUAL_PAYMENT_ID } as const;
const ADDON_PAYMENT = { paymentId: ADDON_PAYMENT_ID, manualPaymentId: null } as const;

/** Two credited payments of one subscription, both charged back on one open mark. */
const WORLD: FakeBillingWorld = {
    subscriptions: { [SUBSCRIPTION_ID]: PRINCIPAL },
    options: { [OPTION_ID]: MONTHLY },
    payments: {
        [PAYMENT_ID]: {
            id: PAYMENT_ID,
            subscriptionId: SUBSCRIPTION_ID,
            addonInstanceId: null,
            amount: 200000
        },
        [ADDON_PAYMENT_ID]: {
            id: ADDON_PAYMENT_ID,
            subscriptionId: null,
            addonInstanceId: ADDON_INSTANCE_ID,
            amount: 90000
        }
    },
    manualPayments: {
        [MANUAL_PAYMENT_ID]: {
            subscriptionId: SUBSCRIPTION_ID,
            periodStart: new Date('2027-03-01T03:00:00.000Z')
        }
    },
    credits: {
        [PAYMENT_ID]: {
            id: CREDIT_ID,
            subscriptionId: SUBSCRIPTION_ID,
            periodStart: new Date('2027-02-01T03:00:00.000Z')
        },
        [MANUAL_PAYMENT_ID]: {
            id: MANUAL_CREDIT_ID,
            subscriptionId: SUBSCRIPTION_ID,
            periodStart: new Date('2027-03-01T03:00:00.000Z')
        }
    },
    periodStarts: {
        [SUBSCRIPTION_ID]: ['2027-02-01T03:00:00.000Z', '2027-03-01T03:00:00.000Z']
    },
    addonInstances: { [ADDON_INSTANCE_ID]: { userId: USER_ID, vertical: 'venue' } },
    markReasons: { [MARK_ID]: 'CONTRACARGO' },
    markPayments: { [MARK_ID]: [PROVIDER_PAYMENT, MANUAL_PAYMENT] }
};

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

const markOpened = (overrides: Record<string, unknown> = {}): IntegrationFact =>
    fact({
        tableName: 'reconciliation_mark',
        rowId: MARK_ID,
        op: 'INSERT',
        next: markRow(overrides)
    });

const markReversed = (overrides: Record<string, unknown> = {}): IntegrationFact =>
    fact({
        tableName: 'reconciliation_mark',
        rowId: MARK_ID,
        op: 'UPDATE',
        old: markRow(overrides),
        next: markRow({
            ...overrides,
            chargeback_outcome: 'REVERSED',
            lifted_at: '2027-04-02T09:30:00+00:00'
        })
    });

function hung(input: {
    readonly rowId: string;
    readonly payment: {
        readonly paymentId: string | null;
        readonly manualPaymentId: string | null;
    };
    readonly hungAt: string;
}): IntegrationFact {
    return fact({
        tableName: 'reconciliation_mark_payment',
        rowId: input.rowId,
        op: 'INSERT',
        next: {
            id: input.rowId,
            mark_id: MARK_ID,
            payment_id: input.payment.paymentId,
            manual_payment_id: input.payment.manualPaymentId,
            hung_at: input.hungAt
        }
    });
}

/** Translates the facts of a whole history, as the relay does, in fact order. */
async function translateAll(
    facts: readonly IntegrationFact[],
    world: FakeBillingWorld
): Promise<readonly IntegrationEventDraft[]> {
    const drafts: IntegrationEventDraft[] = [];
    for (const one of facts) {
        const translator =
            one.tableName === 'reconciliation_mark'
                ? translateReconciliationMarkFact
                : translateReconciliationMarkPaymentFact;
        drafts.push(...(await translator({ fact: one, read: fakeReadPort({ billing: world }) })));
    }
    return drafts;
}

describe('one payment.refunded per charged-back payment of a CONTRACARGO mark', () => {
    it('two payments on one mark → two events with distinct keys, none from the mark INSERT', async () => {
        // Arrange: the mark opens with the provider payment hung in the same transaction;
        // a month later a manual payment is charged back and accumulates on it.
        const history = [
            markOpened(),
            hung({ rowId: FIRST_ROW_ID, payment: PROVIDER_PAYMENT, hungAt: PLACED_AT }),
            hung({ rowId: SECOND_ROW_ID, payment: MANUAL_PAYMENT, hungAt: SECOND_HUNG_AT })
        ];

        // Act
        const drafts = await translateAll(history, WORLD);

        // Assert
        expect(drafts.map(expectContractValid)).toEqual([
            {
                type: 'payment.refunded',
                occurredAt: new Date(PLACED_AT),
                subject: SUBJECT,
                naturalKey: `payment.refunded:chargeback:${MARK_ID}:payment:${PAYMENT_ID}`,
                data: {
                    creditId: CREDIT_ID,
                    paymentId: PAYMENT_ID,
                    manualPaymentId: null,
                    refundId: null,
                    subscriptionId: SUBSCRIPTION_ID,
                    chainId: SUBSCRIPTION_ID,
                    sequence: 1,
                    kind: 'chargeback',
                    amountMinor: 200000,
                    partial: false,
                    executedAt: PLACED_AT,
                    currency: 'ARS'
                }
            },
            {
                type: 'payment.refunded',
                occurredAt: new Date(SECOND_HUNG_AT),
                subject: SUBJECT,
                naturalKey: `payment.refunded:chargeback:${MARK_ID}:manual_payment:${MANUAL_PAYMENT_ID}`,
                data: {
                    creditId: MANUAL_CREDIT_ID,
                    paymentId: null,
                    manualPaymentId: MANUAL_PAYMENT_ID,
                    refundId: null,
                    subscriptionId: SUBSCRIPTION_ID,
                    chainId: SUBSCRIPTION_ID,
                    sequence: 2,
                    kind: 'chargeback',
                    amountMinor: 250000,
                    partial: false,
                    executedAt: SECOND_HUNG_AT,
                    currency: 'ARS'
                }
            }
        ]);
    });

    it('the reversal of that mark → one payment.chargeback_reversed per payment', async () => {
        // Act
        const drafts = await translateAll([markReversed()], WORLD);

        // Assert
        expect(drafts.map(expectContractValid)).toEqual([
            {
                type: 'payment.chargeback_reversed',
                occurredAt: new Date(LIFTED_AT),
                subject: SUBJECT,
                naturalKey: `payment.chargeback_reversed:${MARK_ID}:payment:${PAYMENT_ID}`,
                data: {
                    creditId: CREDIT_ID,
                    markId: MARK_ID,
                    paymentId: PAYMENT_ID,
                    manualPaymentId: null,
                    subscriptionId: SUBSCRIPTION_ID,
                    chainId: SUBSCRIPTION_ID,
                    sequence: 1,
                    amountMinor: 200000,
                    reversedAt: LIFTED_AT,
                    currency: 'ARS'
                }
            },
            {
                type: 'payment.chargeback_reversed',
                occurredAt: new Date(LIFTED_AT),
                subject: SUBJECT,
                naturalKey: `payment.chargeback_reversed:${MARK_ID}:manual_payment:${MANUAL_PAYMENT_ID}`,
                data: {
                    creditId: MANUAL_CREDIT_ID,
                    markId: MARK_ID,
                    paymentId: null,
                    manualPaymentId: MANUAL_PAYMENT_ID,
                    subscriptionId: SUBSCRIPTION_ID,
                    chainId: SUBSCRIPTION_ID,
                    sequence: 2,
                    amountMinor: 250000,
                    reversedAt: LIFTED_AT,
                    currency: 'ARS'
                }
            }
        ]);
    });

    it('a payment hung on a mark of another reason → nothing', async () => {
        const world: FakeBillingWorld = { ...WORLD, markReasons: { [MARK_ID]: 'COBRO_DUPLICADO' } };
        const drafts = await translateAll(
            [hung({ rowId: FIRST_ROW_ID, payment: PROVIDER_PAYMENT, hungAt: PLACED_AT })],
            world
        );
        expect(drafts).toEqual([]);
    });
});

describe('the one-time addon chargeback (hangs no payment) still emits exactly once', () => {
    const ADDON_MARK = { subscription_id: null, addon_instance_id: ADDON_INSTANCE_ID };
    const addonWorld: FakeBillingWorld = {
        ...WORLD,
        markPayments: {},
        markOpenedPayments: { [MARK_ID]: ADDON_PAYMENT }
    };

    it('the mark INSERT emits the payment its opening event names, once', async () => {
        // Act
        const drafts = await translateAll([markOpened(ADDON_MARK)], addonWorld);

        // Assert
        expect(drafts.map((draft) => expectContractValid(draft).naturalKey)).toEqual([
            `payment.refunded:chargeback:${MARK_ID}:payment:${ADDON_PAYMENT_ID}`
        ]);
        expect(drafts[0]?.subject).toEqual({ userId: USER_ID, vertical: 'venue' });
        expect(drafts[0]?.data).toMatchObject({ executedAt: PLACED_AT, amountMinor: 90000 });
    });

    it('its reversal emits one payment.chargeback_reversed', async () => {
        const drafts = await translateAll([markReversed(ADDON_MARK)], addonWorld);
        expect(drafts.map((draft) => expectContractValid(draft).naturalKey)).toEqual([
            `payment.chargeback_reversed:${MARK_ID}:payment:${ADDON_PAYMENT_ID}`
        ]);
    });

    it('a named payment that is ALSO hung emits only from its hung row (no duplicate)', async () => {
        // Arrange
        const world: FakeBillingWorld = {
            ...addonWorld,
            markPayments: { [MARK_ID]: [ADDON_PAYMENT] }
        };
        const history = [
            markOpened(ADDON_MARK),
            hung({ rowId: FIRST_ROW_ID, payment: ADDON_PAYMENT, hungAt: PLACED_AT })
        ];

        // Act
        const opened = await translateAll(history, world);
        const reversed = await translateAll([markReversed(ADDON_MARK)], world);

        // Assert
        expect(opened.map((draft) => draft.naturalKey)).toEqual([
            `payment.refunded:chargeback:${MARK_ID}:payment:${ADDON_PAYMENT_ID}`
        ]);
        expect(reversed.map((draft) => draft.naturalKey)).toEqual([
            `payment.chargeback_reversed:${MARK_ID}:payment:${ADDON_PAYMENT_ID}`
        ]);
    });
});
