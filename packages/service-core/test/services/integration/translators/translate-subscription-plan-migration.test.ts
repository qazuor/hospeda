/**
 * HOS-2780 D-15 (AC-6c): `subscription.plan_changed.direction` is `plan_migration`
 * when S38 applied a change queued by a plan migration, i.e. when the change's
 * `subscription.scheduled_change_applied` event records a non-null
 * `plan_migration_subscription_id`. It wins over `cycle_change` and over the
 * `changeDirection` verdict. An event without the field (written before D-15, or a
 * subscriber's own change) keeps the normal rules, and a succession is never a
 * migration.
 */
import { describe, expect, it } from 'vitest';
import {
    type IntegrationPlanOption,
    translateSubscriptionFact
} from '../../../../src/services/integration';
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
    PRO_MONTHLY,
    PRO_MONTHLY_REF,
    PRO_OPTION_ID,
    PRO_PLAN_VERSION_ID,
    SUBJECT,
    SUBSCRIPTION_ID,
    SUCCESSOR_ID,
    USER_ID
} from './billing-test-kit';
import { expectContractValid, fact, fakeReadPort } from './translator-test-kit';

const ROOT_ID = '9fd6e7f8-091a-4b2c-8d4e-f8091a2b3c4d';
const MIGRATION_PARTICIPANT_ID = 'aa07b8c9-d0e1-4f2a-9b3c-4d5e6f708192';
/** A newer version of the SAME basic plan (what a `PRICE_INCREASE` migration targets). */
const NEXT_VERSION_ID = 'bb18c9d0-e1f2-4a3b-8c4d-5e6f708192a3';
const NEXT_OPTION_ID = 'cc29d0e1-f2a3-4b4c-9d5e-6f708192a3b4';
const NEXT_ANNUAL_OPTION_ID = 'dd3ae1f2-a3b4-4c5d-8e6f-708192a3b4c5';
const EFFECTIVE_AT = new Date('2027-02-01T03:00:00.000Z');
const SUCCEEDED_AT = '2026-11-30T08:15:42.123Z';

const NEXT_MONTHLY: IntegrationPlanOption = {
    ...MONTHLY,
    planVersionId: NEXT_VERSION_ID,
    billingOptionId: NEXT_OPTION_ID,
    amount: 300000
};
const NEXT_ANNUAL: IntegrationPlanOption = {
    ...NEXT_MONTHLY,
    billingOptionId: NEXT_ANNUAL_OPTION_ID,
    cycle: 'annual',
    amount: 3000000
};
const NEXT_MONTHLY_REF = {
    ...MONTHLY_REF,
    planVersionId: NEXT_VERSION_ID,
    listAmountMinor: 300000,
    monthlyListAmountMinor: 300000
} as const;
const NEXT_ANNUAL_REF = {
    ...NEXT_MONTHLY_REF,
    billingCycle: 'annual',
    cycleMonths: 12,
    listAmountMinor: 3000000,
    monthlyListAmountMinor: 250000
} as const;

/** A subscription fact side, keys + watched columns as the trigger copies them. */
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
    succeeded_at: null
};

/**
 * The billing world. `directions` holds the verdicts `changeDirection` would give:
 * a `plan_migration` must never consult them (the fake throws on a missing pair).
 */
const WORLD: FakeBillingWorld = {
    subscriptions: { [SUBSCRIPTION_ID]: PRINCIPAL },
    options: {
        [OPTION_ID]: MONTHLY,
        [ANNUAL_OPTION_ID]: ANNUAL,
        [NEXT_OPTION_ID]: NEXT_MONTHLY,
        [NEXT_ANNUAL_OPTION_ID]: NEXT_ANNUAL,
        [PRO_OPTION_ID]: PRO_MONTHLY
    },
    chains: { [SUBSCRIPTION_ID]: { rootId: ROOT_ID, memberIds: [ROOT_ID, SUBSCRIPTION_ID] } },
    appliedEffectiveAt: { [SUBSCRIPTION_ID]: EFFECTIVE_AT },
    directions: {
        [`${PLAN_VERSION_ID}>${NEXT_VERSION_ID}`]: 'upgrade',
        [`${PLAN_VERSION_ID}>${PRO_PLAN_VERSION_ID}`]: 'upgrade'
    }
};

/** Translates an S38 anchor move from the basic monthly pair onto `to`. */
async function translateS38(input: {
    readonly to: { readonly planVersionId: string; readonly billingOptionId: string };
    readonly world: FakeBillingWorld;
}) {
    const read = fakeReadPort({ billing: input.world });
    return translateSubscriptionFact({
        fact: fact({
            tableName: 'subscription',
            rowId: SUBSCRIPTION_ID,
            op: 'UPDATE',
            old: ROW,
            next: {
                ...ROW,
                plan_version_id: input.to.planVersionId,
                billing_option_id: input.to.billingOptionId
            }
        }),
        read
    });
}

/** The full expected draft of an S38 change onto `to`. */
function s38Draft(input: {
    readonly direction: string;
    readonly toPlanVersionId: string;
    readonly to: object;
}) {
    return {
        type: 'subscription.plan_changed',
        occurredAt: EFFECTIVE_AT,
        subject: SUBJECT,
        naturalKey: `subscription.plan_changed:${SUBSCRIPTION_ID}:${input.toPlanVersionId}:${EFFECTIVE_AT.toISOString()}`,
        data: {
            chainId: ROOT_ID,
            direction: input.direction,
            fromSubscriptionId: SUBSCRIPTION_ID,
            toSubscriptionId: SUBSCRIPTION_ID,
            from: MONTHLY_REF,
            to: input.to,
            effectiveAt: EFFECTIVE_AT.toISOString()
        }
    };
}

const MIGRATED: FakeBillingWorld = {
    ...WORLD,
    appliedMigrationIds: { [SUBSCRIPTION_ID]: MIGRATION_PARTICIPANT_ID }
};

describe('translateSubscriptionFact — direction plan_migration (D-15)', () => {
    it.each([
        {
            name: 'same plan, same cycle, newer version (PRICE_INCREASE) → plan_migration, not the upgrade verdict',
            to: { planVersionId: NEXT_VERSION_ID, billingOptionId: NEXT_OPTION_ID },
            ref: NEXT_MONTHLY_REF
        },
        {
            name: 'same plan, monthly → annual of the newer version → plan_migration, not cycle_change',
            to: { planVersionId: NEXT_VERSION_ID, billingOptionId: NEXT_ANNUAL_OPTION_ID },
            ref: NEXT_ANNUAL_REF
        },
        {
            name: 'another plan (RETIREMENT onto pro) → plan_migration, not the upgrade verdict',
            to: { planVersionId: PRO_PLAN_VERSION_ID, billingOptionId: PRO_OPTION_ID },
            ref: PRO_MONTHLY_REF
        }
    ])('$name', async ({ to, ref }) => {
        // Arrange: the S38 event of this change records the migration participant.
        const world = { ...MIGRATED, directions: {} };

        // Act
        const drafts = await translateS38({ to, world });

        // Assert: changeDirection is never consulted (no verdict in this world).
        expect(drafts).toHaveLength(1);
        expect(expectContractValid(drafts[0])).toEqual(
            s38Draft({ direction: 'plan_migration', toPlanVersionId: to.planVersionId, to: ref })
        );
    });
});

describe('translateSubscriptionFact — an S38 event without a migration id keeps the normal rules', () => {
    it.each([
        {
            name: 'same plan, same cycle, newer version → the changeDirection verdict',
            to: { planVersionId: NEXT_VERSION_ID, billingOptionId: NEXT_OPTION_ID },
            ref: NEXT_MONTHLY_REF,
            direction: 'upgrade'
        },
        {
            name: 'same plan, monthly → annual → cycle_change',
            to: { planVersionId: PLAN_VERSION_ID, billingOptionId: ANNUAL_OPTION_ID },
            ref: ANNUAL_REF,
            direction: 'cycle_change'
        }
    ])('$name', async ({ to, ref, direction }) => {
        // Arrange: a subscriber's change, or an event written before D-15 (no field).
        // Act
        const drafts = await translateS38({ to, world: WORLD });

        // Assert
        expect(drafts).toHaveLength(1);
        expect(expectContractValid(drafts[0])).toEqual(
            s38Draft({ direction, toPlanVersionId: to.planVersionId, to: ref })
        );
    });
});

describe('translateSubscriptionFact — a succession is never plan_migration, and reads `to` at succeeded_at', () => {
    it('S18 closes a succession on a subscription whose earlier S38 change was a migration → the verdict', async () => {
        // Arrange: the predecessor's own S38 history names a migration; the succession
        // it now closes is the subscriber's.
        const old = { ...ROW, status: 'CANCELLED' };
        const world: FakeBillingWorld = {
            ...MIGRATED,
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

        const read = fakeReadPort({ billing: world });

        // Act
        const drafts = await translateSubscriptionFact({
            fact: fact({
                tableName: 'subscription',
                rowId: SUBSCRIPTION_ID,
                op: 'UPDATE',
                old,
                next: { ...old, succeeded_by_id: SUCCESSOR_ID, succeeded_at: SUCCEEDED_AT }
            }),
            read
        });

        // Assert
        expect(drafts).toHaveLength(1);
        expect(expectContractValid(drafts[0])).toEqual({
            type: 'subscription.plan_changed',
            occurredAt: new Date(SUCCEEDED_AT),
            subject: SUBJECT,
            naturalKey: `subscription.plan_changed:${SUCCESSOR_ID}:${PRO_PLAN_VERSION_ID}:${SUCCEEDED_AT}`,
            data: {
                chainId: ROOT_ID,
                direction: 'upgrade',
                fromSubscriptionId: SUBSCRIPTION_ID,
                toSubscriptionId: SUCCESSOR_ID,
                from: MONTHLY_REF,
                to: PRO_MONTHLY_REF,
                effectiveAt: SUCCEEDED_AT
            }
        });
        // `to` is the successor's anchor at the stored close instant, the only anchor read
        // (never the capture instant), so the backfill rebuilds the same `to`.
        expect(read.calls.filter((call) => call.startsWith('readAnchorAt:'))).toEqual([
            `readAnchorAt:${SUCCESSOR_ID}@${SUCCEEDED_AT}`
        ]);
    });
});
