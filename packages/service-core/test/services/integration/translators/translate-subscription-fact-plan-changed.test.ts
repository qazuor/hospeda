/**
 * HOS-2780 AC-6 (subscription row of the 7.3 table): `subscription` facts that move
 * the plan become `subscription.plan_changed` (S38 anchor move, S18 succession close),
 * and its `direction` (D-11 `cycle_change`, else the `changeDirection` verdict).
 */
import { describe, expect, it } from 'vitest';
import { IntegrationFactUndecidedError } from '../../../../src/services/integration';
import {
    ANNUAL,
    ANNUAL_OPTION_ID,
    ANNUAL_REF,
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
    SUCCESSOR_ID
} from './billing-test-kit';
import { ROOT_ID, ROW, SUCCEEDED_AT, translate, WORLD } from './subscription-fact-test-kit';
import { CAPTURED_AT, expectContractValid, TXID } from './translator-test-kit';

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
        const { drafts, calls } = await translate({
            tableName: 'subscription',
            rowId: SUBSCRIPTION_ID,
            op: 'UPDATE',
            old,
            next: ROW,
            world
        });

        // Assert
        // D-16: the applied change is looked up by the fact's own transaction.
        expect(calls).toContain(`readAppliedChange:${SUBSCRIPTION_ID}@${TXID}`);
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
