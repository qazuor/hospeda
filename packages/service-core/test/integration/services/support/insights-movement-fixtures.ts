/**
 * HOS-3733: subscriptions moved through the real capture trigger and the production translator. A
 * trigger stamps the real clock, so each fact is moved to the instant the case needs first.
 */
import { type DrizzleClient, eq, integrationFacts, subscriptions } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { readSubscriptionMovement } from '../../../../src/index.js';
import {
    createIntegrationTranslatorRegistry,
    type IntegrationEventDraft,
    insertIntegrationEvents
} from '../../../../src/services/integration/index.js';
import { withServiceTestTransaction } from '../helpers.js';
import {
    seedCoveragePlanVersion,
    seedCoverageSubscription,
    seedCoverageUser
} from './coverage-fixtures.js';
import { hideCommittedAccounts } from './insights-money-fixtures.js';

/** The production translators, with a verdict of their own for a change of plan. */
export const production = createIntegrationTranslatorRegistry({
    changeDirection: async () => ({ direction: 'UP' })
});

export const NOW = new Date('2031-03-15T15:00:00.000Z');
export const JANUARY = new Date('2031-01-10T15:00:00.000Z');
export const FEBRUARY = new Date('2031-02-10T15:00:00.000Z');
export const MARCH = new Date('2031-03-10T15:00:00.000Z');

export const actor = {
    id: '00000000-0000-4000-8000-000000000001',
    roles: [RoleEnum.ADMIN],
    permissions: [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT]
};

export const read = (tx: DrizzleClient, month?: string, now = NOW) =>
    readSubscriptionMovement({ actor, month }, { clock: { now: () => now }, executor: tx });

export const NOTHING = {
    signups: 0,
    reactivations: 0,
    suspended: 0,
    paused: 0,
    cancelScheduled: 0,
    cancelled: 0,
    cancelledWhileStopped: 0
};
export const NO_PLAN_CHANGES = { upgrades: 0, downgrades: 0, cycleChanges: 0, migrations: 0 };

export async function alone(run: (tx: DrizzleClient) => Promise<void>): Promise<void> {
    await withServiceTestTransaction(async (tx) => {
        await hideCommittedAccounts(tx);
        await tx.delete(integrationFacts);
        await run(tx);
    });
}

export const captureAt = (tx: DrizzleClient, at: Date) =>
    tx.update(integrationFacts).set({ capturedAt: at });

/** Translates what the trigger captured since the last time, as if it had happened `at`. */
export async function relay(tx: DrizzleClient, at: Date): Promise<void> {
    await captureAt(tx, at);
    const facts = await tx
        .select()
        .from(integrationFacts)
        .where(eq(integrationFacts.tableName, 'subscription'))
        .orderBy(integrationFacts.id);
    const translator = production.registry.subscription;
    if (!translator) throw new Error('no subscription translator');
    const drafts: IntegrationEventDraft[] = [];
    for (const fact of facts)
        drafts.push(...(await translator({ fact, read: production.buildRead({ tx }) })));
    await insertIntegrationEvents({ tx, drafts });
    await tx.delete(integrationFacts);
}

/** A subscription that went through the given statuses, one relay each. */
export async function seedMoved(
    tx: DrizzleClient,
    steps: readonly (readonly [status: string, at: Date])[],
    input: { readonly userId?: string; readonly succeedsId?: string } = {}
) {
    const userId = input.userId ?? (await seedCoverageUser(tx)).userId;
    const plan = await seedCoveragePlanVersion(tx, 'accommodation');
    const { subscriptionId: id } = await seedCoverageSubscription(tx, {
        userId,
        vertical: 'accommodation',
        ...plan,
        status: 'PENDING_AUTHORIZATION',
        createdAt: steps[0]?.[1] ?? JANUARY,
        succeedsId: input.succeedsId
    });
    await relay(tx, steps[0]?.[1] ?? JANUARY);
    for (const [status, at] of steps) await move(tx, id, status, at);
    return { id, userId, ...plan };
}

export async function move(tx: DrizzleClient, id: string, status: string, at: Date): Promise<void> {
    await tx.update(subscriptions).set({ status }).where(eq(subscriptions.id, id));
    await relay(tx, at);
}

/** Closes a succession: the old one ends as the new one takes over. */
export async function succeed(
    tx: DrizzleClient,
    from: string,
    to: string,
    at: Date
): Promise<void> {
    await tx
        .update(subscriptions)
        .set({ status: 'CANCELLED', succeededById: to, succeededAt: at })
        .where(eq(subscriptions.id, from));
    await relay(tx, at);
}
