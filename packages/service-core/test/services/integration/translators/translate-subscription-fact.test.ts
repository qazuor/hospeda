/**
 * HOS-2780 AC-6 (subscription row of the 7.3 table), AC-7 and AC-13a:
 * `subscription` facts become `subscription.created`, `subscription.status_changed`
 * and `subscription.plan_changed`; a `LAPIDA` never emits; partners emit normally.
 */
import { describe, expect, it } from 'vitest';
import {
    IntegrationFactUndecidedError,
    translateSubscriptionFact
} from '../../../../src/services/integration';
import {
    ADDON_ID,
    ADDON_INSTANCE_ID,
    ANNUAL,
    ANNUAL_OPTION_ID,
    ANNUAL_REF,
    COMPLEMENT_ID,
    type FakeBillingWorld,
    MONTHLY,
    MONTHLY_REF,
    OPTION_ID,
    PLAN_VERSION_ID,
    PRINCIPAL,
    PRO_ANNUAL,
    PRO_ANNUAL_OPTION_ID,
    PRO_ANNUAL_REF,
    PRO_MONTHLY,
    PRO_MONTHLY_REF,
    PRO_OPTION_ID,
    PRO_PLAN_VERSION_ID,
    SUBJECT,
    SUBSCRIPTION_ID,
    SUCCESSOR_ID,
    USER_ID
} from './billing-test-kit';
import {
    CAPTURED_AT,
    expectContractValid,
    FACT_ID,
    fact,
    fakeReadPort,
    TXID
} from './translator-test-kit';

const ROOT_ID = '9fd6e7f8-091a-4b2c-8d4e-f8091a2b3c4d';
/** The close instant S18 stored on the predecessor; deliberately not the capture instant (D-14). */
const SUCCEEDED_AT = new Date('2026-11-30T08:15:42.123Z');

/** A subscription fact side: keys + watched columns, as the trigger copies them. */
const ROW = {
    id: SUBSCRIPTION_ID,
    user_id: USER_ID,
    vertical: 'accommodation',
    class: 'PRINCIPAL',
    payment_method: 'CARD',
    succeeds_id: null,
    cancellation_reason: null,
    service_ends_at: null,
    status: 'ACTIVE',
    plan_version_id: PLAN_VERSION_ID,
    billing_option_id: OPTION_ID,
    succeeded_by_id: null,
    succeeded_at: null,
    created_at: '2026-11-20T12:00:00.000+00:00'
};

const WORLD: FakeBillingWorld = {
    subscriptions: { [SUBSCRIPTION_ID]: PRINCIPAL },
    options: { [OPTION_ID]: MONTHLY, [PRO_OPTION_ID]: PRO_MONTHLY },
    chains: { [SUBSCRIPTION_ID]: { rootId: ROOT_ID, memberIds: [ROOT_ID, SUBSCRIPTION_ID] } },
    directions: {
        [`${PLAN_VERSION_ID}>${PRO_PLAN_VERSION_ID}`]: 'upgrade',
        [`${PRO_PLAN_VERSION_ID}>${PLAN_VERSION_ID}`]: 'downgrade'
    }
};

async function translate(
    input: Parameters<typeof fact>[0] & { readonly world?: FakeBillingWorld }
) {
    const read = fakeReadPort({ billing: input.world ?? WORLD });
    const drafts = await translateSubscriptionFact({ fact: fact(input), read });
    return { drafts, calls: read.calls };
}

describe('translateSubscriptionFact — subscription.created', () => {
    it('INSERT of a PRINCIPAL → subscription.created with its PlanRef and chain', async () => {
        // Arrange
        const next = { ...ROW, status: 'PENDING_AUTHORIZATION', succeeds_id: ROOT_ID };

        // Act
        const { drafts, calls } = await translate({
            tableName: 'subscription',
            rowId: SUBSCRIPTION_ID,
            op: 'INSERT',
            next
        });

        // Assert
        expect(drafts).toHaveLength(1);
        expect(expectContractValid(drafts[0])).toEqual({
            type: 'subscription.created',
            occurredAt: new Date(ROW.created_at),
            subject: SUBJECT,
            naturalKey: `subscription.created:${SUBSCRIPTION_ID}`,
            data: {
                subscriptionId: SUBSCRIPTION_ID,
                class: 'PRINCIPAL',
                chainId: ROOT_ID,
                succeedsSubscriptionId: ROOT_ID,
                plan: MONTHLY_REF,
                addon: null,
                paymentMethod: 'CARD',
                status: 'PENDING_AUTHORIZATION'
            }
        });
        // The list price is read as of this fact (spec 7.4).
        expect(calls).toContain(`readPlanOption:${OPTION_ID}@${FACT_ID}`);
    });

    it('INSERT of a COMPLEMENTO → subscription.created with its addon, own chain', async () => {
        // Arrange
        const world: FakeBillingWorld = {
            complements: {
                [COMPLEMENT_ID]: {
                    addonInstanceId: ADDON_INSTANCE_ID,
                    addonId: ADDON_ID,
                    slug: 'destacado',
                    name: 'Destacado',
                    chargeKind: 'PERIODICO',
                    cycle: 'monthly',
                    price: 90000
                }
            }
        };
        const next = {
            ...ROW,
            id: COMPLEMENT_ID,
            class: 'COMPLEMENTO',
            status: 'PENDING_AUTHORIZATION',
            plan_version_id: null,
            billing_option_id: null
        };

        // Act
        const { drafts } = await translate({
            tableName: 'subscription',
            rowId: COMPLEMENT_ID,
            op: 'INSERT',
            next,
            world
        });

        // Assert
        expect(expectContractValid(drafts[0])).toEqual({
            type: 'subscription.created',
            occurredAt: new Date(ROW.created_at),
            subject: SUBJECT,
            naturalKey: `subscription.created:${COMPLEMENT_ID}`,
            data: {
                subscriptionId: COMPLEMENT_ID,
                class: 'COMPLEMENTO',
                chainId: COMPLEMENT_ID,
                succeedsSubscriptionId: null,
                plan: null,
                addon: {
                    addonId: ADDON_ID,
                    slug: 'destacado',
                    name: 'Destacado',
                    chargeKind: 'PERIODICO',
                    cycle: 'monthly',
                    priceMinor: 90000
                },
                paymentMethod: 'CARD',
                status: 'PENDING_AUTHORIZATION'
            }
        });
    });

    it('a partner subscription emits like any other (AC-13a)', async () => {
        // Arrange
        const partnerOption = { ...MONTHLY, vertical: 'partner' };
        const world: FakeBillingWorld = { ...WORLD, options: { [OPTION_ID]: partnerOption } };
        const next = { ...ROW, vertical: 'partner', payment_method: 'MANUAL' };

        // Act
        const { drafts } = await translate({
            tableName: 'subscription',
            rowId: SUBSCRIPTION_ID,
            op: 'INSERT',
            next,
            world
        });

        // Assert
        const draft = expectContractValid(drafts[0]);
        expect(draft.subject).toEqual({ userId: USER_ID, vertical: 'partner' });
        expect(draft.data).toMatchObject({
            paymentMethod: 'MANUAL',
            plan: { ...MONTHLY_REF, vertical: 'partner' }
        });
    });

    it('a COMPLEMENTO without its addon instance fails the fact instead of guessing', async () => {
        const next = { ...ROW, id: COMPLEMENT_ID, class: 'COMPLEMENTO' };
        await expect(
            translate({
                tableName: 'subscription',
                rowId: COMPLEMENT_ID,
                op: 'INSERT',
                next,
                world: {}
            })
        ).rejects.toBeInstanceOf(IntegrationFactUndecidedError);
    });
});

describe('translateSubscriptionFact — LAPIDA (AC-7)', () => {
    const tombstone = {
        ...ROW,
        class: 'LAPIDA',
        status: 'CANCELLED',
        user_id: null,
        vertical: null,
        payment_method: null
    };

    it('INSERT of a LAPIDA → nothing', async () => {
        const { drafts } = await translate({
            tableName: 'subscription',
            rowId: SUBSCRIPTION_ID,
            op: 'INSERT',
            next: tombstone
        });
        expect(drafts).toEqual([]);
    });

    it('any UPDATE of a LAPIDA → nothing, even with an owner', async () => {
        const old = { ...tombstone, user_id: USER_ID, vertical: 'accommodation' };
        const { drafts } = await translate({
            tableName: 'subscription',
            rowId: SUBSCRIPTION_ID,
            op: 'UPDATE',
            old,
            next: { ...old, succeeded_by_id: SUCCESSOR_ID }
        });
        expect(drafts).toEqual([]);
    });
});

describe('translateSubscriptionFact — subscription.status_changed', () => {
    it('status changed → status_changed with the reason and service end of the same write', async () => {
        // Arrange
        const next = {
            ...ROW,
            status: 'CANCEL_SCHEDULED',
            cancellation_reason: 'TOO_EXPENSIVE',
            service_ends_at: '2027-01-04T15:02:11.123456+00:00'
        };

        // Act
        const { drafts } = await translate({
            tableName: 'subscription',
            rowId: SUBSCRIPTION_ID,
            op: 'UPDATE',
            old: ROW,
            next
        });

        // Assert
        expect(drafts).toHaveLength(1);
        expect(expectContractValid(drafts[0])).toEqual({
            type: 'subscription.status_changed',
            occurredAt: CAPTURED_AT,
            subject: SUBJECT,
            naturalKey: `subscription.status_changed:${SUBSCRIPTION_ID}:ACTIVE:CANCEL_SCHEDULED:${TXID}:${FACT_ID}`,
            data: {
                subscriptionId: SUBSCRIPTION_ID,
                chainId: ROOT_ID,
                from: 'ACTIVE',
                to: 'CANCEL_SCHEDULED',
                cancellationReason: 'TOO_EXPENSIVE',
                serviceEndsAt: '2027-01-04T15:02:11.123Z'
            }
        });
    });

    it('a COMPLEMENTO status change emits too, on its own chain', async () => {
        const old = {
            ...ROW,
            id: COMPLEMENT_ID,
            class: 'COMPLEMENTO',
            status: 'PENDING_AUTHORIZATION'
        };
        const { drafts } = await translate({
            tableName: 'subscription',
            rowId: COMPLEMENT_ID,
            op: 'UPDATE',
            old,
            next: { ...old, status: 'ACTIVE' }
        });
        expect(expectContractValid(drafts[0]).data).toMatchObject({
            subscriptionId: COMPLEMENT_ID,
            chainId: COMPLEMENT_ID,
            from: 'PENDING_AUTHORIZATION',
            to: 'ACTIVE',
            cancellationReason: null,
            serviceEndsAt: null
        });
    });
});

describe('translateSubscriptionFact — subscription.plan_changed', () => {
    it('S38 moved the anchor → one plan_changed on the same row at the recorded effective_at', async () => {
        // Arrange
        const effectiveAt = new Date('2027-01-01T03:00:00.000Z');
        const old = {
            ...ROW,
            plan_version_id: PRO_PLAN_VERSION_ID,
            billing_option_id: PRO_OPTION_ID
        };
        const world: FakeBillingWorld = {
            ...WORLD,
            appliedEffectiveAt: { [SUBSCRIPTION_ID]: effectiveAt }
        };

        // Act
        const { drafts } = await translate({
            tableName: 'subscription',
            rowId: SUBSCRIPTION_ID,
            op: 'UPDATE',
            old,
            next: ROW,
            world
        });

        // Assert
        expect(drafts).toHaveLength(1);
        expect(expectContractValid(drafts[0])).toEqual({
            type: 'subscription.plan_changed',
            occurredAt: effectiveAt,
            subject: SUBJECT,
            naturalKey: `subscription.plan_changed:${SUBSCRIPTION_ID}:${PLAN_VERSION_ID}:2027-01-01T03:00:00.000Z`,
            data: {
                chainId: ROOT_ID,
                direction: 'downgrade',
                fromSubscriptionId: SUBSCRIPTION_ID,
                toSubscriptionId: SUBSCRIPTION_ID,
                from: PRO_MONTHLY_REF,
                to: MONTHLY_REF,
                effectiveAt: '2027-01-01T03:00:00.000Z'
            }
        });
    });

    it('S18 closed a succession → one plan_changed from the predecessor to the successor', async () => {
        // Arrange: the predecessor died; S18 links it to its successor.
        const old = { ...ROW, status: 'CANCELLED' };
        const world: FakeBillingWorld = {
            ...WORLD,
            subscriptions: {
                [SUBSCRIPTION_ID]: PRINCIPAL,
                [SUCCESSOR_ID]: {
                    ...PRINCIPAL,
                    id: SUCCESSOR_ID,
                    planVersionId: PRO_PLAN_VERSION_ID,
                    billingOptionId: PRO_OPTION_ID
                }
            }
        };

        // Act
        const { drafts, calls } = await translate({
            tableName: 'subscription',
            rowId: SUBSCRIPTION_ID,
            op: 'UPDATE',
            old,
            next: {
                ...old,
                succeeded_by_id: SUCCESSOR_ID,
                succeeded_at: '2026-11-30T08:15:42.123+00:00'
            },
            world
        });

        // Assert
        expect(drafts).toHaveLength(1);
        expect(expectContractValid(drafts[0])).toEqual({
            type: 'subscription.plan_changed',
            occurredAt: SUCCEEDED_AT,
            subject: SUBJECT,
            naturalKey: `subscription.plan_changed:${SUCCESSOR_ID}:${PRO_PLAN_VERSION_ID}:${SUCCEEDED_AT.toISOString()}`,
            data: {
                chainId: ROOT_ID,
                direction: 'upgrade',
                fromSubscriptionId: SUBSCRIPTION_ID,
                toSubscriptionId: SUCCESSOR_ID,
                from: MONTHLY_REF,
                to: PRO_MONTHLY_REF,
                effectiveAt: SUCCEEDED_AT.toISOString()
            }
        });
        // The successor's plan at the stored close instant, never the capture instant.
        expect(calls).toContain(`readAnchorAt:${SUCCESSOR_ID}@${SUCCEEDED_AT.toISOString()}`);
    });

    it('a succession close without succeeded_at fails the fact instead of dating it with the capture instant', async () => {
        // Arrange: a close fact whose row lacks the close instant (D-14 makes it impossible
        // in the database; the translator still refuses rather than guess).
        const old = { ...ROW, status: 'CANCELLED' };
        const world: FakeBillingWorld = {
            ...WORLD,
            subscriptions: {
                [SUBSCRIPTION_ID]: PRINCIPAL,
                [SUCCESSOR_ID]: { ...PRINCIPAL, id: SUCCESSOR_ID }
            }
        };

        // Act
        const attempt = translate({
            tableName: 'subscription',
            rowId: SUBSCRIPTION_ID,
            op: 'UPDATE',
            old,
            next: { ...old, succeeded_by_id: SUCCESSOR_ID, succeeded_at: null },
            world
        });

        // Assert
        await expect(attempt).rejects.toBeInstanceOf(IntegrationFactUndecidedError);
        await expect(attempt).rejects.toMatchObject({ code: 'SUCCESSION_WITHOUT_CLOSE_INSTANT' });
    });

    it('the successor INSERT alone emits no plan_changed (a succession can still be cut)', async () => {
        const next = {
            ...ROW,
            id: SUCCESSOR_ID,
            succeeds_id: SUBSCRIPTION_ID,
            status: 'PENDING_AUTHORIZATION',
            plan_version_id: PRO_PLAN_VERSION_ID,
            billing_option_id: PRO_OPTION_ID
        };
        const { drafts } = await translate({
            tableName: 'subscription',
            rowId: SUCCESSOR_ID,
            op: 'INSERT',
            next
        });
        expect(drafts.map((draft) => draft.type)).toEqual(['subscription.created']);
    });

    it('a status change and an anchor move in one write → both events', async () => {
        const old = {
            ...ROW,
            status: 'GRACE_PERIOD',
            plan_version_id: PRO_PLAN_VERSION_ID,
            billing_option_id: PRO_OPTION_ID
        };
        const { drafts } = await translate({
            tableName: 'subscription',
            rowId: SUBSCRIPTION_ID,
            op: 'UPDATE',
            old,
            next: ROW
        });
        expect(drafts.map((draft) => expectContractValid(draft).type)).toEqual([
            'subscription.status_changed',
            'subscription.plan_changed'
        ]);
        // No recorded effective_at → the capture instant.
        expect(drafts[1]?.occurredAt).toEqual(CAPTURED_AT);
    });
});

describe('translateSubscriptionFact — subscription.plan_changed direction (cycle_change)', () => {
    const effectiveAt = new Date('2027-03-01T03:00:00.000Z');
    const world: FakeBillingWorld = {
        ...WORLD,
        options: {
            [OPTION_ID]: MONTHLY,
            [ANNUAL_OPTION_ID]: ANNUAL,
            [PRO_OPTION_ID]: PRO_MONTHLY,
            [PRO_ANNUAL_OPTION_ID]: PRO_ANNUAL
        },
        appliedEffectiveAt: { [SUBSCRIPTION_ID]: effectiveAt }
    };

    it.each([
        {
            name: 'same plan, monthly → annual → cycle_change',
            from: { planVersionId: PLAN_VERSION_ID, billingOptionId: OPTION_ID, ref: MONTHLY_REF },
            to: {
                planVersionId: PLAN_VERSION_ID,
                billingOptionId: ANNUAL_OPTION_ID,
                ref: ANNUAL_REF
            },
            direction: 'cycle_change'
        },
        {
            name: 'same plan, annual → monthly → cycle_change',
            from: {
                planVersionId: PLAN_VERSION_ID,
                billingOptionId: ANNUAL_OPTION_ID,
                ref: ANNUAL_REF
            },
            to: { planVersionId: PLAN_VERSION_ID, billingOptionId: OPTION_ID, ref: MONTHLY_REF },
            direction: 'cycle_change'
        },
        {
            name: 'plan and cycle change (basic monthly → pro annual) → the changeDirection verdict',
            from: { planVersionId: PLAN_VERSION_ID, billingOptionId: OPTION_ID, ref: MONTHLY_REF },
            to: {
                planVersionId: PRO_PLAN_VERSION_ID,
                billingOptionId: PRO_ANNUAL_OPTION_ID,
                ref: PRO_ANNUAL_REF
            },
            direction: 'upgrade'
        },
        {
            name: 'plan and cycle change (pro annual → basic monthly) → the changeDirection verdict',
            from: {
                planVersionId: PRO_PLAN_VERSION_ID,
                billingOptionId: PRO_ANNUAL_OPTION_ID,
                ref: PRO_ANNUAL_REF
            },
            to: { planVersionId: PLAN_VERSION_ID, billingOptionId: OPTION_ID, ref: MONTHLY_REF },
            direction: 'downgrade'
        },
        {
            name: 'plan change, same cycle (basic monthly → pro monthly) → the changeDirection verdict',
            from: { planVersionId: PLAN_VERSION_ID, billingOptionId: OPTION_ID, ref: MONTHLY_REF },
            to: {
                planVersionId: PRO_PLAN_VERSION_ID,
                billingOptionId: PRO_OPTION_ID,
                ref: PRO_MONTHLY_REF
            },
            direction: 'upgrade'
        },
        {
            name: 'plan change, same cycle (pro monthly → basic monthly) → the changeDirection verdict',
            from: {
                planVersionId: PRO_PLAN_VERSION_ID,
                billingOptionId: PRO_OPTION_ID,
                ref: PRO_MONTHLY_REF
            },
            to: { planVersionId: PLAN_VERSION_ID, billingOptionId: OPTION_ID, ref: MONTHLY_REF },
            direction: 'downgrade'
        }
    ])('S38 anchor move: $name', async ({ from, to, direction }) => {
        // Arrange: the fake world declares no direction for a same-version pair, so a
        // changeDirection call on a cycle-only change would throw.
        const old = {
            ...ROW,
            plan_version_id: from.planVersionId,
            billing_option_id: from.billingOptionId
        };
        const next = {
            ...ROW,
            plan_version_id: to.planVersionId,
            billing_option_id: to.billingOptionId
        };

        // Act
        const { drafts } = await translate({
            tableName: 'subscription',
            rowId: SUBSCRIPTION_ID,
            op: 'UPDATE',
            old,
            next,
            world
        });

        // Assert
        expect(drafts).toHaveLength(1);
        expect(expectContractValid(drafts[0])).toEqual({
            type: 'subscription.plan_changed',
            occurredAt: effectiveAt,
            subject: SUBJECT,
            naturalKey: `subscription.plan_changed:${SUBSCRIPTION_ID}:${to.planVersionId}:2027-03-01T03:00:00.000Z`,
            data: {
                chainId: ROOT_ID,
                direction,
                fromSubscriptionId: SUBSCRIPTION_ID,
                toSubscriptionId: SUBSCRIPTION_ID,
                from: from.ref,
                to: to.ref,
                effectiveAt: '2027-03-01T03:00:00.000Z'
            }
        });
    });

    it('S18 closed a same-plan succession that only changes the cycle → cycle_change, no changeDirection needed', async () => {
        // Arrange: the annual predecessor is succeeded by a monthly successor of the same
        // plan and version; the world has no directions at all.
        const old = { ...ROW, status: 'CANCELLED', billing_option_id: ANNUAL_OPTION_ID };
        const successionWorld: FakeBillingWorld = {
            ...world,
            directions: {},
            subscriptions: {
                [SUBSCRIPTION_ID]: { ...PRINCIPAL, billingOptionId: ANNUAL_OPTION_ID },
                [SUCCESSOR_ID]: { ...PRINCIPAL, id: SUCCESSOR_ID }
            }
        };

        // Act
        const { drafts } = await translate({
            tableName: 'subscription',
            rowId: SUBSCRIPTION_ID,
            op: 'UPDATE',
            old,
            next: {
                ...old,
                succeeded_by_id: SUCCESSOR_ID,
                succeeded_at: '2026-11-30T08:15:42.123+00:00'
            },
            world: successionWorld
        });

        // Assert
        expect(drafts).toHaveLength(1);
        expect(expectContractValid(drafts[0])).toEqual({
            type: 'subscription.plan_changed',
            occurredAt: SUCCEEDED_AT,
            subject: SUBJECT,
            naturalKey: `subscription.plan_changed:${SUCCESSOR_ID}:${PLAN_VERSION_ID}:${SUCCEEDED_AT.toISOString()}`,
            data: {
                chainId: ROOT_ID,
                direction: 'cycle_change',
                fromSubscriptionId: SUBSCRIPTION_ID,
                toSubscriptionId: SUCCESSOR_ID,
                from: ANNUAL_REF,
                to: MONTHLY_REF,
                effectiveAt: SUCCEEDED_AT.toISOString()
            }
        });
    });
});
