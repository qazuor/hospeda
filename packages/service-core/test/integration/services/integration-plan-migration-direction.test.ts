/**
 * HOS-2780 D-15 against PostgreSQL: S38 records the plan migration participant of the
 * change it applies on its `subscription.scheduled_change_applied` event, and the
 * PRODUCTION subscription translator, through the production read port, turns that
 * change into `subscription.plan_changed` with `direction: 'plan_migration'`. A change
 * the subscriber queued records null and keeps the normal rules (`cycle_change` here,
 * which needs no `changeDirection`: the test registry wires none).
 *
 * Each case runs in a rolled-back transaction and translates the transaction's own
 * facts (the relay's code and read port minus the commit).
 */
import {
    billingDeadlineVersions,
    type DrizzleClient,
    planMigrationSubscriptions,
    planMigrations,
    sql,
    subscriptionScheduledChanges
} from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';
import { applyScheduledChangeInTx } from '../../../src/services/billing/subscription/apply-scheduled-change.service.js';
import {
    closeServiceTestPool,
    isServiceTestDbAvailable,
    withServiceTestTransaction
} from './helpers';
import { expectValid, insertPlan, insertUser, translate } from './integration-translators.kit';

afterAll(closeServiceTestPool);

const EFFECTIVE_AT = new Date('2026-06-01T03:00:00.000Z');
const APPLIED_AT = new Date('2026-06-01T09:00:00.000Z');

/** Adds a version of the same plan with one monthly option; returns the pair. */
async function insertNextVersion(input: {
    readonly tx: DrizzleClient;
    readonly planId: string;
}): Promise<{ readonly planVersionId: string; readonly billingOptionId: string }> {
    const version = await input.tx.execute<{ id: string }>(
        sql`INSERT INTO plan_version (plan_id, vertical, rank, sellable, current, trial_days, allows_pause)
            VALUES (${input.planId}, 'accommodation', 2, true, false, 30, false) RETURNING id`
    );
    const planVersionId = String(version.rows[0]?.id);
    const option = await input.tx.execute<{ id: string }>(
        sql`INSERT INTO billing_option (plan_version_id, cycle, amount, currency)
            VALUES (${planVersionId}, 'monthly', 180000, 'ARS') RETURNING id`
    );
    return { planVersionId, billingOptionId: String(option.rows[0]?.id) };
}

/** Adds the annual option of a plan version; returns its id. */
async function insertAnnualOption(input: {
    readonly tx: DrizzleClient;
    readonly planVersionId: string;
}): Promise<string> {
    const option = await input.tx.execute<{ id: string }>(
        sql`INSERT INTO billing_option (plan_version_id, cycle, amount, currency)
            VALUES (${input.planVersionId}, 'annual', 1500000, 'ARS') RETURNING id`
    );
    return String(option.rows[0]?.id);
}

/** Inserts an ACTIVE PRINCIPAL card subscription on the pair; returns its id. */
async function insertActiveSubscription(input: {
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
    const id = String(result.rows[0]?.id);
    await input.tx.execute(sql`UPDATE subscription SET status = 'ACTIVE' WHERE id = ${id}`);
    return id;
}

/** Opens a `PRICE_INCREASE` migration with the subscription as a participant. */
async function insertMigrationParticipant(input: {
    readonly tx: DrizzleClient;
    readonly userId: string;
    readonly subscriptionId: string;
    readonly sourcePlanVersionId: string;
    readonly targetPlanVersionId: string;
}): Promise<string> {
    const [deadline] = await input.tx
        .select({ version: billingDeadlineVersions.version })
        .from(billingDeadlineVersions)
        .limit(1);
    if (!deadline) throw new Error('Billing deadline fixture missing');
    const [migration] = await input.tx
        .insert(planMigrations)
        .values({
            vertical: 'accommodation',
            sourcePlanVersionId: input.sourcePlanVersionId,
            targetPlanVersionId: input.targetPlanVersionId,
            reason: 'PRICE_INCREASE',
            announcedAt: new Date('2026-01-01T00:00:00Z'),
            noticeDays: 60,
            deadlineVersion: deadline.version,
            signedBy: input.userId
        })
        .returning({ id: planMigrations.id });
    if (!migration) throw new Error('Plan migration fixture missing');
    const [participant] = await input.tx
        .insert(planMigrationSubscriptions)
        .values({
            planMigrationId: migration.id,
            subscriptionId: input.subscriptionId,
            applicationDate: EFFECTIVE_AT,
            status: 'PENDIENTE'
        })
        .returning({ id: planMigrationSubscriptions.id });
    if (!participant) throw new Error('Plan migration participant fixture missing');
    return participant.id;
}

/** Queues the change and lets S38 apply it in the same transaction. */
async function queueAndApply(input: {
    readonly tx: DrizzleClient;
    readonly subscriptionId: string;
    readonly target: { readonly planVersionId: string; readonly billingOptionId: string };
    readonly planMigrationSubscriptionId: string | null;
}): Promise<void> {
    await input.tx.insert(subscriptionScheduledChanges).values({
        subscriptionId: input.subscriptionId,
        targetPlanVersionId: input.target.planVersionId,
        targetBillingOptionId: input.target.billingOptionId,
        effectiveAt: EFFECTIVE_AT,
        ...(input.planMigrationSubscriptionId
            ? { planMigrationSubscriptionId: input.planMigrationSubscriptionId }
            : {})
    });
    const result = await applyScheduledChangeInTx({
        subscriptionId: input.subscriptionId,
        now: APPLIED_AT,
        tx: input.tx
    });
    expect(result.outcome).toBe('APPLIED');
}

describe('D-15: a plan migration applied by S38 is plan_migration', () => {
    it.skipIf(!isServiceTestDbAvailable())(
        'a same-plan same-cycle PRICE_INCREASE applied by S38 → plan_migration through the real port',
        async () => {
            await withServiceTestTransaction(async (tx) => {
                // Arrange
                const userId = await insertUser(tx, 'itr-migration');
                const plan = await insertPlan(tx);
                const next = await insertNextVersion({ tx, planId: plan.planId });
                const subscriptionId = await insertActiveSubscription({ tx, userId, ...plan });
                const participantId = await insertMigrationParticipant({
                    tx,
                    userId,
                    subscriptionId,
                    sourcePlanVersionId: plan.planVersionId,
                    targetPlanVersionId: next.planVersionId
                });

                // Act
                await queueAndApply({
                    tx,
                    subscriptionId,
                    target: next,
                    planMigrationSubscriptionId: participantId
                });
                const drafts = await translate({
                    tx,
                    table: 'subscription',
                    rowId: subscriptionId
                });

                // Assert
                expectValid(drafts);
                const changed = drafts.filter(
                    (draft) => draft.type === 'subscription.plan_changed'
                );
                expect(changed).toHaveLength(1);
                expect(changed[0]?.occurredAt).toEqual(EFFECTIVE_AT);
                expect(changed[0]?.naturalKey).toBe(
                    `subscription.plan_changed:${subscriptionId}:${next.planVersionId}:${EFFECTIVE_AT.toISOString()}`
                );
                expect(changed[0]?.data).toMatchObject({
                    direction: 'plan_migration',
                    fromSubscriptionId: subscriptionId,
                    toSubscriptionId: subscriptionId,
                    from: { planVersionId: plan.planVersionId, listAmountMinor: 150000 },
                    to: { planVersionId: next.planVersionId, listAmountMinor: 180000 },
                    effectiveAt: EFFECTIVE_AT.toISOString()
                });
            });
        }
    );

    it.skipIf(!isServiceTestDbAvailable())(
        'a change the subscriber queued records no migration → the normal rules (cycle_change)',
        async () => {
            await withServiceTestTransaction(async (tx) => {
                // Arrange
                const userId = await insertUser(tx, 'itr-migration');
                const plan = await insertPlan(tx);
                const annualOptionId = await insertAnnualOption({
                    tx,
                    planVersionId: plan.planVersionId
                });
                const subscriptionId = await insertActiveSubscription({ tx, userId, ...plan });

                // Act
                await queueAndApply({
                    tx,
                    subscriptionId,
                    target: { planVersionId: plan.planVersionId, billingOptionId: annualOptionId },
                    planMigrationSubscriptionId: null
                });
                const drafts = await translate({
                    tx,
                    table: 'subscription',
                    rowId: subscriptionId
                });

                // Assert
                expectValid(drafts);
                const changed = drafts.filter(
                    (draft) => draft.type === 'subscription.plan_changed'
                );
                expect(changed).toHaveLength(1);
                expect(changed[0]?.data).toMatchObject({
                    direction: 'cycle_change',
                    from: { billingCycle: 'monthly', cycleMonths: 1 },
                    to: { billingCycle: 'annual', cycleMonths: 12 }
                });
            });
        }
    );
});
