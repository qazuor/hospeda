/**
 * HOS-2780 AC-6 (covered_period row of the 7.3 table), AC-8, AC-9, AC-10, AC-11
 * and AC-13a: `covered_period` facts become `payment.credited` and
 * `payment.released`, with the spec 7.5 `sequence` over the chain.
 */
import { INTEGRATION_CAPTURED_TABLE_NAMES, INTEGRATION_CAPTURED_TABLES } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    createIntegrationTranslatorRegistry,
    translateCoveredPeriodFact
} from '../../../../src/services/integration';
import {
    ADDON_ID,
    ADDON_INSTANCE_ID,
    ANNUAL,
    ANNUAL_OPTION_ID,
    COMPLEMENT_ID,
    CREDIT_ID,
    type FakeBillingWorld,
    MANUAL_PAYMENT_ID,
    MONTHLY,
    MONTHLY_REF,
    OPTION_ID,
    PAYMENT_ID,
    PLAN_VERSION_ID,
    PRINCIPAL,
    PRO_MONTHLY,
    PRO_MONTHLY_REF,
    PRO_OPTION_ID,
    PRO_PLAN_VERSION_ID,
    SUBJECT,
    SUBSCRIPTION_ID,
    SUCCESSOR_ID,
    USER_ID
} from './billing-test-kit';
import { expectContractValid, FACT_ID, fact, fakeReadPort } from './translator-test-kit';

const JAN = '2027-01-01T03:00:00.000Z';
const FEB = '2027-02-01T03:00:00.000Z';
const MAR = '2027-03-01T03:00:00.000Z';
const APR = '2027-04-01T03:00:00.000Z';
const MAY = '2027-05-01T03:00:00.000Z';
const CREDITED_AT = '2027-01-01T03:04:05.000Z';
const RECREDIT_ID = 'aed7e8f9-0a1b-4c2d-9e3f-0a1b2c3d4e5f';

/** A `covered_period` fact side as the trigger copies it. */
function period(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        id: CREDIT_ID,
        subscription_id: SUBSCRIPTION_ID,
        period_start: '2027-01-01T03:00:00+00:00',
        payment_id: PAYMENT_ID,
        manual_payment_id: null,
        credited_at: '2027-01-01T03:04:05+00:00',
        released_at: null,
        ...overrides
    };
}

/** A promo-discounted card charge: 200 000 charged on a 250 000 list price. */
const WORLD: FakeBillingWorld = {
    subscriptions: { [SUBSCRIPTION_ID]: PRINCIPAL },
    options: { [OPTION_ID]: MONTHLY, [ANNUAL_OPTION_ID]: ANNUAL, [PRO_OPTION_ID]: PRO_MONTHLY },
    payments: {
        [PAYMENT_ID]: {
            id: PAYMENT_ID,
            subscriptionId: SUBSCRIPTION_ID,
            addonInstanceId: null,
            amount: 200000
        }
    },
    periodStarts: { [SUBSCRIPTION_ID]: [JAN] }
};

async function credit(input: {
    readonly next: Record<string, unknown>;
    readonly world?: FakeBillingWorld;
    readonly rowId?: string;
}) {
    const read = fakeReadPort({ billing: input.world ?? WORLD });
    const drafts = await translateCoveredPeriodFact({
        fact: fact({
            tableName: 'covered_period',
            rowId: input.rowId ?? String(input.next.id),
            op: 'INSERT',
            next: input.next
        }),
        read
    });
    return { drafts, calls: read.calls };
}

describe('translateCoveredPeriodFact — payment.credited', () => {
    it('a promo-discounted card credit → chargedAmountMinor is what was charged, plan carries list prices (AC-9)', async () => {
        // Act
        const { drafts, calls } = await credit({ next: period() });

        // Assert
        expect(drafts).toHaveLength(1);
        expect(expectContractValid(drafts[0])).toEqual({
            type: 'payment.credited',
            occurredAt: new Date(CREDITED_AT),
            subject: SUBJECT,
            naturalKey: `payment.credited:${CREDIT_ID}`,
            data: {
                creditId: CREDIT_ID,
                paymentId: PAYMENT_ID,
                manualPaymentId: null,
                source: 'card',
                subscriptionId: SUBSCRIPTION_ID,
                chainId: SUBSCRIPTION_ID,
                subscriptionClass: 'PRINCIPAL',
                sequence: 1,
                kind: 'period',
                periodStart: JAN,
                periodEnd: FEB,
                creditedAt: CREDITED_AT,
                plan: MONTHLY_REF,
                addonInstanceId: null,
                chargedAmountMinor: 200000,
                currency: 'ARS'
            }
        });
        // The option that governed the period, priced as of this fact (spec 7.4).
        expect(calls).toEqual([
            `readAnchorAt:${SUBSCRIPTION_ID}@${JAN}`,
            `readPlanOption:${OPTION_ID}@${FACT_ID}`
        ]);
    });

    it('a MANUAL subscription credited by a REGISTERED manual payment → source manual, charged = the option amount (AC-10)', async () => {
        // Arrange
        const world: FakeBillingWorld = {
            ...WORLD,
            subscriptions: { [SUBSCRIPTION_ID]: { ...PRINCIPAL, paymentMethod: 'MANUAL' } }
        };

        // Act
        const { drafts } = await credit({
            next: period({ payment_id: null, manual_payment_id: MANUAL_PAYMENT_ID }),
            world
        });

        // Assert
        expect(expectContractValid(drafts[0]).data).toMatchObject({
            paymentId: null,
            manualPaymentId: MANUAL_PAYMENT_ID,
            source: 'manual',
            chargedAmountMinor: 250000,
            plan: MONTHLY_REF
        });
    });

    it('prices the period by the anchor that governed it, not the current one', async () => {
        // Arrange: S38 later moved the row to pro; this period was sold on basic.
        const world: FakeBillingWorld = {
            ...WORLD,
            subscriptions: {
                [SUBSCRIPTION_ID]: {
                    ...PRINCIPAL,
                    planVersionId: PRO_PLAN_VERSION_ID,
                    billingOptionId: PRO_OPTION_ID
                }
            },
            anchors: {
                [SUBSCRIPTION_ID]: { planVersionId: PLAN_VERSION_ID, billingOptionId: OPTION_ID }
            }
        };

        // Act
        const { drafts } = await credit({ next: period(), world });

        // Assert
        expect(expectContractValid(drafts[0]).data).toMatchObject({ plan: MONTHLY_REF });
        expect(PRO_MONTHLY_REF.planSlug).toBe('pro');
    });

    it('a COMPLEMENTO credit → plan null, its addon instance, period by the addon cycle', async () => {
        // Arrange
        const world: FakeBillingWorld = {
            subscriptions: {
                [COMPLEMENT_ID]: {
                    ...PRINCIPAL,
                    id: COMPLEMENT_ID,
                    class: 'COMPLEMENTO',
                    planVersionId: null,
                    billingOptionId: null
                }
            },
            complements: {
                [COMPLEMENT_ID]: {
                    addonInstanceId: ADDON_INSTANCE_ID,
                    addonId: ADDON_ID,
                    slug: 'destacado',
                    name: 'Destacado',
                    chargeKind: 'PERIODICO',
                    cycle: 'quarterly',
                    price: 90000
                }
            },
            payments: {
                [PAYMENT_ID]: {
                    id: PAYMENT_ID,
                    subscriptionId: COMPLEMENT_ID,
                    addonInstanceId: null,
                    amount: 90000
                }
            }
        };

        // Act
        const { drafts } = await credit({
            next: period({ subscription_id: COMPLEMENT_ID }),
            world
        });

        // Assert
        expect(expectContractValid(drafts[0]).data).toMatchObject({
            subscriptionId: COMPLEMENT_ID,
            chainId: COMPLEMENT_ID,
            subscriptionClass: 'COMPLEMENTO',
            sequence: 1,
            plan: null,
            addonInstanceId: ADDON_INSTANCE_ID,
            periodEnd: APR,
            chargedAmountMinor: 90000
        });
    });

    it('a partner credit emits normally, subject vertical partner (AC-13a)', async () => {
        const world: FakeBillingWorld = {
            ...WORLD,
            subscriptions: { [SUBSCRIPTION_ID]: { ...PRINCIPAL, vertical: 'partner' } },
            options: { [OPTION_ID]: { ...MONTHLY, vertical: 'partner' } }
        };
        const { drafts } = await credit({ next: period(), world });
        expect(expectContractValid(drafts[0]).subject).toEqual({
            userId: USER_ID,
            vertical: 'partner'
        });
    });

    it('a LAPIDA never credits; a stray covered period of one emits nothing', async () => {
        const world: FakeBillingWorld = {
            ...WORLD,
            subscriptions: { [SUBSCRIPTION_ID]: { ...PRINCIPAL, class: 'LAPIDA' } }
        };
        expect((await credit({ next: period(), world })).drafts).toEqual([]);
    });

    it('an ACUERDO MANUAL credit ends its period on the calendar day (May 1, not Apr 20)', async () => {
        const entry = '2027-03-20T15:00:00.000Z';
        const mayFirst = '2027-05-01T03:00:00.000Z';
        const world: FakeBillingWorld = {
            subscriptions: {
                [SUBSCRIPTION_ID]: {
                    ...PRINCIPAL,
                    class: 'ACUERDO',
                    paymentMethod: 'MANUAL',
                    planVersionId: null,
                    billingOptionId: null,
                    agreementVersionId: 'f5a6b7c8-d9e0-4f1a-8b3c-4d5e6f708192'
                }
            },
            agreementVersionTerms: {
                [SUBSCRIPTION_ID]: {
                    paymentMethod: 'MANUAL',
                    cycle: 'monthly',
                    amountMinor: 50000,
                    currency: 'ARS'
                }
            },
            periodStarts: { [SUBSCRIPTION_ID]: [entry] }
        };

        const { drafts, calls } = await credit({
            next: period({
                subscription_id: SUBSCRIPTION_ID,
                period_start: '2027-03-20T15:00:00+00:00',
                payment_id: null,
                manual_payment_id: MANUAL_PAYMENT_ID,
                credited_at: '2027-03-20T15:04:05+00:00'
            }),
            world
        });

        expect(expectContractValid(drafts[0]).data).toMatchObject({
            subscriptionClass: 'ACUERDO',
            source: 'manual',
            plan: null,
            addonInstanceId: null,
            periodStart: entry,
            periodEnd: mayFirst,
            chargedAmountMinor: 50000
        });
        expect(calls).toContain(`readAgreementVersionTerms:${SUBSCRIPTION_ID}`);
    });
});

describe('translateCoveredPeriodFact — sequence (AC-11, spec 7.5)', () => {
    /** Credits `periodStart` with the chain holding `starts`; returns sequence and periodEnd. */
    async function sequenceOf(input: {
        readonly periodStart: string;
        readonly starts: Readonly<Record<string, readonly string[]>>;
        readonly world?: FakeBillingWorld;
        readonly next?: Record<string, unknown>;
    }) {
        const world: FakeBillingWorld = {
            ...WORLD,
            ...input.world,
            periodStarts: input.starts
        };
        const { drafts } = await credit({
            next: input.next ?? period({ period_start: input.periodStart }),
            world
        });
        return expectContractValid(drafts[0]).data as {
            sequence: number;
            periodEnd: string;
            chainId: string;
            creditId: string;
        };
    }

    it('first monthly credit → 1', async () => {
        const data = await sequenceOf({ periodStart: JAN, starts: { [SUBSCRIPTION_ID]: [JAN] } });
        expect(data).toMatchObject({ sequence: 1, periodEnd: FEB });
    });

    it('first annual credit → 1, whatever the cycle length', async () => {
        const data = await sequenceOf({
            periodStart: JAN,
            starts: { [SUBSCRIPTION_ID]: [JAN] },
            world: {
                subscriptions: {
                    [SUBSCRIPTION_ID]: { ...PRINCIPAL, billingOptionId: ANNUAL_OPTION_ID }
                }
            }
        });
        expect(data).toMatchObject({ sequence: 1, periodEnd: '2028-01-01T03:00:00.000Z' });
    });

    it('renewal → 2', async () => {
        const data = await sequenceOf({
            periodStart: FEB,
            starts: { [SUBSCRIPTION_ID]: [JAN, FEB] }
        });
        expect(data).toMatchObject({ sequence: 2, periodEnd: MAR });
    });

    it('a released and re-credited period keeps its sequence and gets a new creditId', async () => {
        const data = await sequenceOf({
            periodStart: FEB,
            starts: { [SUBSCRIPTION_ID]: [JAN, FEB, FEB] },
            next: period({ id: RECREDIT_ID, period_start: FEB })
        });
        expect(data).toMatchObject({ sequence: 2, creditId: RECREDIT_ID });
    });

    it('a pause adds no period, so it does not advance the sequence', async () => {
        // Jan and Feb credited, paused in Mar–Apr (no covered period), resumed in May.
        const data = await sequenceOf({
            periodStart: MAY,
            starts: { [SUBSCRIPTION_ID]: [JAN, FEB, MAY] }
        });
        expect(data.sequence).toBe(3);
    });

    it('a late manual payment reimputed to a new period_start counts at its new position, once', async () => {
        // Feb was declared unpaid (no row); the late payment was reimputed to Apr.
        const data = await sequenceOf({
            periodStart: APR,
            starts: { [SUBSCRIPTION_ID]: [JAN, APR] },
            next: period({
                period_start: APR,
                payment_id: null,
                manual_payment_id: MANUAL_PAYMENT_ID
            })
        });
        expect(data.sequence).toBe(2);
    });

    it('after an upgrade succession the successor continues the predecessor count', async () => {
        const data = await sequenceOf({
            periodStart: MAR,
            starts: { [SUBSCRIPTION_ID]: [JAN, FEB], [SUCCESSOR_ID]: [MAR] },
            world: {
                subscriptions: {
                    [SUCCESSOR_ID]: {
                        ...PRINCIPAL,
                        id: SUCCESSOR_ID,
                        planVersionId: PRO_PLAN_VERSION_ID,
                        billingOptionId: PRO_OPTION_ID
                    }
                },
                chains: {
                    [SUCCESSOR_ID]: {
                        rootId: SUBSCRIPTION_ID,
                        memberIds: [SUBSCRIPTION_ID, SUCCESSOR_ID]
                    }
                }
            },
            next: period({ subscription_id: SUCCESSOR_ID, period_start: MAR })
        });
        expect(data).toMatchObject({ sequence: 3, chainId: SUBSCRIPTION_ID });
    });
});

describe('translateCoveredPeriodFact — payment.released', () => {
    it('released_at set → payment.released (reason refund) with the credit sequence', async () => {
        // Arrange
        const read = fakeReadPort({
            billing: { ...WORLD, periodStarts: { [SUBSCRIPTION_ID]: [JAN, FEB] } }
        });
        const old = period({ period_start: FEB });
        const next = { ...old, released_at: '2027-02-10T12:00:00+00:00' };

        // Act
        const drafts = await translateCoveredPeriodFact({
            fact: fact({ tableName: 'covered_period', rowId: CREDIT_ID, op: 'UPDATE', old, next }),
            read
        });

        // Assert
        expect(drafts).toHaveLength(1);
        expect(expectContractValid(drafts[0])).toEqual({
            type: 'payment.released',
            occurredAt: new Date('2027-02-10T12:00:00.000Z'),
            subject: SUBJECT,
            naturalKey: `payment.released:${CREDIT_ID}`,
            data: {
                creditId: CREDIT_ID,
                subscriptionId: SUBSCRIPTION_ID,
                chainId: SUBSCRIPTION_ID,
                sequence: 2,
                reason: 'refund',
                releasedAt: '2027-02-10T12:00:00.000Z'
            }
        });
    });

    it('an UPDATE that does not newly release emits nothing', async () => {
        const released = period({ released_at: '2027-02-10T12:00:00+00:00' });
        const drafts = await translateCoveredPeriodFact({
            fact: fact({
                tableName: 'covered_period',
                rowId: CREDIT_ID,
                op: 'UPDATE',
                old: released,
                next: { ...released, released_at: '2027-02-11T12:00:00+00:00' }
            }),
            read: fakeReadPort({ billing: WORLD })
        });
        expect(drafts).toEqual([]);
    });
});

describe('courtesies, permanent grants and promos never credit (AC-8)', () => {
    it('only covered_period produces payment.credited; grant and promo tables are not captured', () => {
        // A covered period exists only for real money (CHECK: exactly one of
        // payment_id / manual_payment_id). Courtesy grants, permanent grants and
        // promos live in their own tables, which carry no capture trigger and no
        // translator, so they cannot reach payment.credited.
        const captured = [...INTEGRATION_CAPTURED_TABLE_NAMES];
        for (const table of captured) {
            expect(table, table).not.toMatch(/courtesy|grant|promo/);
        }
        const registry = createIntegrationTranslatorRegistry().registry;
        expect(Object.keys(registry)).toEqual(expect.arrayContaining(['covered_period']));
        expect(INTEGRATION_CAPTURED_TABLES.covered_period.keys).toEqual(
            expect.arrayContaining(['payment_id', 'manual_payment_id'])
        );
    });
});
