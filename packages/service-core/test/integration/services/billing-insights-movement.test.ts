/**
 * HOS-3733: the changes come from the real capture trigger and the production translator. A trigger
 * stamps the real clock, so each case moves its facts to the instant it needs before translating.
 */
import {
    and,
    billingOptions,
    type DrizzleClient,
    eq,
    integrationEvents,
    integrationFacts,
    sql,
    subscriptions
} from '@repo/db';
import { INTEGRATION_EVENT_VERSION, PermissionEnum, RoleEnum } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { readSubscriptionMovement } from '../../../src/index.js';
import {
    createIntegrationTranslatorRegistry,
    type IntegrationEventDraft,
    insertIntegrationEvents,
    translateIntegrationFacts
} from '../../../src/services/integration/index.js';
import { closeServiceTestPool, getServiceTestDb, withServiceTestTransaction } from './helpers.js';
import {
    seedCoveragePlanVersion,
    seedCoverageSubscription,
    seedCoverageUser
} from './support/coverage-fixtures.js';
import {
    hideCommittedAccounts,
    makeInternal,
    seedRecurringAddon
} from './support/insights-money-fixtures.js';

/** The production translators, with a verdict of their own for a change of plan. */
const production = createIntegrationTranslatorRegistry({
    changeDirection: async () => ({ direction: 'UP' })
});

const between = vi.hoisted(() => ({ run: null as null | (() => Promise<void>) }));

// Lets a case write between the coverage check and the counts.
vi.mock('../../../src/services/billing/insights/movement-coverage.js', async (original) => {
    const module =
        await original<
            typeof import('../../../src/services/billing/insights/movement-coverage.js')
        >();
    return {
        ...module,
        readMovementGap: async (input: Parameters<typeof module.readMovementGap>[0]) => {
            const gap = await module.readMovementGap(input);
            await between.run?.();
            return gap;
        }
    };
});

afterEach(() => {
    between.run = null;
});
afterAll(closeServiceTestPool);

const NOW = new Date('2031-03-15T15:00:00.000Z');
const JANUARY = new Date('2031-01-10T15:00:00.000Z');
const FEBRUARY = new Date('2031-02-10T15:00:00.000Z');
const MARCH = new Date('2031-03-10T15:00:00.000Z');

const actor = {
    id: '00000000-0000-4000-8000-000000000001',
    roles: [RoleEnum.ADMIN],
    permissions: [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT]
};

const read = (tx: DrizzleClient, month?: string, now = NOW) =>
    readSubscriptionMovement({ actor, month }, { clock: { now: () => now }, executor: tx });

const NOTHING = {
    signups: 0,
    reactivations: 0,
    suspended: 0,
    paused: 0,
    cancelScheduled: 0,
    cancelled: 0
};
const NO_PLAN_CHANGES = { upgrades: 0, downgrades: 0, cycleChanges: 0, migrations: 0 };

async function alone(run: (tx: DrizzleClient) => Promise<void>): Promise<void> {
    await withServiceTestTransaction(async (tx) => {
        await hideCommittedAccounts(tx);
        await tx.delete(integrationFacts);
        await run(tx);
    });
}

const captureAt = (tx: DrizzleClient, at: Date) =>
    tx.update(integrationFacts).set({ capturedAt: at });

/** Translates what the trigger captured since the last time, as if it had happened `at`. */
async function relay(tx: DrizzleClient, at: Date): Promise<void> {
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
async function seedMoved(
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

async function move(tx: DrizzleClient, id: string, status: string, at: Date): Promise<void> {
    await tx.update(subscriptions).set({ status }).where(eq(subscriptions.id, id));
    await relay(tx, at);
}

/** Closes a succession: the old one ends as the new one takes over. */
async function succeed(tx: DrizzleClient, from: string, to: string, at: Date): Promise<void> {
    await tx
        .update(subscriptions)
        .set({ status: 'CANCELLED', succeededById: to, succeededAt: at })
        .where(eq(subscriptions.id, from));
    await relay(tx, at);
}

describe('AC-F7a-7.9: what changed in a covered month', () => {
    it('counts each change once, and only the ones of the month', async () => {
        await alone(async (tx) => {
            const active = ['ACTIVE', JANUARY] as const;
            await seedMoved(tx, [['ACTIVE', FEBRUARY]]);
            for (const step of ['SUSPENDED', 'PAUSED', 'CANCEL_SCHEDULED', 'CANCELLED'])
                await seedMoved(tx, [active, [step, FEBRUARY]]);
            for (const step of ['SUSPENDED', 'PAUSED', 'CANCEL_SCHEDULED'])
                await seedMoved(tx, [active, [step, JANUARY], ['ACTIVE', FEBRUARY]]);
            await seedMoved(tx, [active, ['CANCEL_SCHEDULED', JANUARY], ['CANCELLED', FEBRUARY]]);
            // Not paying on time and paying late is no movement.
            await seedMoved(tx, [active, ['GRACE_PERIOD', FEBRUARY], ['ACTIVE', FEBRUARY]]);
            await seedMoved(tx, [['ABANDONED', FEBRUARY]]);

            expect(await read(tx, '2031-02')).toEqual({
                month: '2031-02',
                partial: false,
                complete: true,
                counts: {
                    principals: {
                        signups: 1,
                        reactivations: 3,
                        suspended: 1,
                        paused: 1,
                        cancelScheduled: 1,
                        cancelled: 2,
                        planChanges: NO_PLAN_CHANGES
                    },
                    addons: NOTHING
                }
            });
        });
    });

    it('takes the month edges in Argentine time', async () => {
        await alone(async (tx) => {
            await seedMoved(tx, [['ACTIVE', JANUARY]]);
            await seedMoved(tx, [['ACTIVE', new Date('2031-02-01T02:59:59.999Z')]]);
            await seedMoved(tx, [['ACTIVE', new Date('2031-02-01T03:00:00.000Z')]]);
            await seedMoved(tx, [['ACTIVE', new Date('2031-03-01T02:59:59.999Z')]]);
            await seedMoved(tx, [['ACTIVE', new Date('2031-03-01T03:00:00.000Z')]]);

            expect((await read(tx, '2031-02')).counts?.principals.signups).toBe(2);
            const march = await read(tx);
            expect(march).toMatchObject({ month: '2031-03', partial: true, complete: true });
            expect(march.counts?.principals.signups).toBe(1);
        });
    });

    it('tells plan changes apart, and add-ons from plans', async () => {
        await alone(async (tx) => {
            const { id, planVersionId, billingOptionId, userId } = await seedMoved(tx, [
                ['ACTIVE', JANUARY]
            ]);
            const [annual] = await tx
                .insert(billingOptions)
                .values({ planVersionId, cycle: 'annual', amount: 2_500_000, currency: 'ARS' })
                .returning({ id: billingOptions.id });
            await tx
                .update(subscriptions)
                .set({ billingOptionId: annual?.id })
                .where(eq(subscriptions.id, id));
            await relay(tx, FEBRUARY);
            const [cycleChange] = await tx
                .select({ data: integrationEvents.data })
                .from(integrationEvents)
                .where(
                    and(
                        eq(integrationEvents.type, 'subscription.plan_changed'),
                        eq(integrationEvents.subjectUserId, userId)
                    )
                );
            expect(cycleChange?.data).toMatchObject({ toSubscriptionId: id });
            for (const direction of ['upgrade', 'downgrade', 'plan_migration'])
                await insertIntegrationEvents({
                    tx,
                    drafts: [
                        {
                            type: 'subscription.plan_changed',
                            occurredAt: FEBRUARY,
                            subject: { userId, vertical: 'accommodation' },
                            naturalKey: `movement-test:${direction}:${id}`,
                            data: { ...cycleChange?.data, direction }
                        } as IntegrationEventDraft
                    ]
                });
            const addon = await seedRecurringAddon(tx, {
                userId,
                price: 100_000,
                status: 'PENDING_AUTHORIZATION'
            });
            await relay(tx, JANUARY);
            await move(tx, addon, 'ACTIVE', FEBRUARY);
            await move(tx, addon, 'CANCELLED', FEBRUARY);

            expect(billingOptionId).not.toBe(annual?.id);
            expect((await read(tx, '2031-02')).counts).toEqual({
                principals: {
                    ...NOTHING,
                    planChanges: { upgrades: 1, downgrades: 1, cycleChanges: 1, migrations: 1 }
                },
                addons: { ...NOTHING, signups: 1, cancelled: 1 }
            });
        });
    });
});

describe('AC-F7a-7.10: a plan change made by succession', () => {
    it('counts once as a change, even when it closes in another month', async () => {
        await alone(async (tx) => {
            const old = await seedMoved(tx, [['ACTIVE', JANUARY]]);
            const next = await seedMoved(tx, [['ACTIVE', FEBRUARY]], {
                userId: old.userId,
                succeedsId: old.id
            });
            await succeed(tx, old.id, next.id, MARCH);

            const february = await read(tx, '2031-02');
            const march = await read(tx, '2031-03');

            expect(february.counts?.principals).toEqual({
                ...NOTHING,
                planChanges: NO_PLAN_CHANGES
            });
            const { planChanges, ...statuses } = march.counts?.principals ?? {};
            expect(statuses).toEqual(NOTHING);
            expect(Object.values(planChanges ?? {}).reduce((sum, n) => sum + n, 0)).toBe(1);
        });
    });

    it('knows the successor by its predecessor when it does not name it', async () => {
        await alone(async (tx) => {
            const old = await seedMoved(tx, [['ACTIVE', JANUARY]]);
            const next = await seedMoved(tx, [['ACTIVE', FEBRUARY]]);
            await succeed(tx, old.id, next.id, FEBRUARY);

            expect((await read(tx, '2031-02')).counts?.principals.signups).toBe(0);
        });
    });
});

describe('AC-F7a-7.11: a month that is not covered has no numbers', () => {
    const gapOf = async (tx: DrizzleClient, month: string, now?: Date) => {
        const { complete, counts, ...rest } = await read(tx, month, now);
        expect(complete).toBe(false);
        expect(counts).toBeNull();
        return 'reason' in rest ? rest.reason : null;
    };

    it('when it started before the first live change, imported ones aside', async () => {
        await alone(async (tx) => {
            // Long before anything another file may have committed.
            const now = new Date('2001-04-15T15:00:00.000Z');
            const { userId } = await seedCoverageUser(tx);
            await insertIntegrationEvents({
                tx,
                drafts: [
                    {
                        historical: true,
                        type: 'subscription.status_changed',
                        occurredAt: new Date('2001-02-10T15:00:00.000Z'),
                        subject: { userId, vertical: 'accommodation' },
                        naturalKey: `movement-test:imported:${userId}`,
                        data: {}
                    } as IntegrationEventDraft
                ]
            });
            await seedMoved(tx, [['ACTIVE', new Date('2001-03-10T15:00:00.000Z')]]);

            expect(await gapOf(tx, '2001-03', now)).toBe('BEFORE_LIVE_CAPTURE');
            expect((await read(tx, '2001-04', now)).complete).toBe(true);
        });
    });

    it('when part of it is older than 400 days', async () => {
        await alone(async (tx) => {
            await seedMoved(tx, [['ACTIVE', new Date('2030-01-10T15:00:00.000Z')]]);
            const start = new Date('2030-03-01T03:00:00.000Z').getTime();
            const at = (days: number, ms = 0) => new Date(start + days * 86_400_000 + ms);

            expect((await read(tx, '2030-03', at(400))).complete).toBe(true);
            expect(await gapOf(tx, '2030-03', at(400, 1))).toBe('BEYOND_RETENTION');
        });
    });

    it('while a change waits to be translated, and after one fails', async () => {
        await alone(async (tx) => {
            const { id } = await seedMoved(tx, [['ACTIVE', JANUARY]]);
            await tx
                .update(subscriptions)
                .set({ status: 'PAUSED' })
                .where(eq(subscriptions.id, id));
            await captureAt(tx, new Date(NOW.getTime() - 1000));

            expect(await gapOf(tx, '2031-03')).toBe('PENDING_FACTS');
            // The change is from March: February is whole.
            expect((await read(tx, '2031-02')).complete).toBe(true);
            await tx.update(integrationFacts).set({ failedAt: NOW, failureReason: 'Error:TEST' });
            expect(await gapOf(tx, '2031-03')).toBe('FAILED_FACTS');
        });
    });

    it('when an event of the month was quarantined', async () => {
        await alone(async (tx) => {
            const { id, userId } = await seedMoved(tx, [['ACTIVE', JANUARY]]);
            // The counts never read this type: only the coverage can notice it.
            await insertIntegrationEvents({
                tx,
                drafts: [
                    {
                        type: 'subscription.created',
                        occurredAt: FEBRUARY,
                        subject: { userId, vertical: 'accommodation' },
                        naturalKey: `movement-test:quarantined:${id}`,
                        data: { subscriptionId: id }
                    } as unknown as IntegrationEventDraft
                ]
            });

            expect(await gapOf(tx, '2031-02')).toBe('INVALID_EVENTS');
            expect((await read(tx, '2031-03')).complete).toBe(true);
        });
    });

    it('when a stored event does not fit its contract', async () => {
        await alone(async (tx) => {
            const { id, userId } = await seedMoved(tx, [['ACTIVE', JANUARY]]);
            // The writer would quarantine it: this is one stored under an older contract.
            await tx.insert(integrationEvents).values({
                seq: sql<number>`nextval('integration_event_seq')`,
                version: INTEGRATION_EVENT_VERSION,
                type: 'subscription.status_changed',
                occurredAt: FEBRUARY,
                subjectUserId: userId,
                subjectVertical: 'accommodation',
                naturalKey: `movement-test:old-contract:${id}`,
                data: { subscriptionId: id }
            });

            expect(await gapOf(tx, '2031-02')).toBe('INVALID_EVENTS');
        });
    });
});

describe('AC-F7a-1.5: an account that turned internal later', () => {
    it('stops counting, in signups and in plan changes', async () => {
        await alone(async (tx) => {
            await seedMoved(tx, [['ABANDONED', JANUARY]]);
            const { id, userId, planVersionId } = await seedMoved(tx, [['ACTIVE', FEBRUARY]]);
            const [annual] = await tx
                .insert(billingOptions)
                .values({ planVersionId, cycle: 'annual', amount: 2_500_000, currency: 'ARS' })
                .returning({ id: billingOptions.id });
            await tx
                .update(subscriptions)
                .set({ billingOptionId: annual?.id })
                .where(eq(subscriptions.id, id));
            await relay(tx, FEBRUARY);

            const before = await read(tx, '2031-02');
            expect(before.counts?.principals).toMatchObject({
                signups: 1,
                planChanges: { cycleChanges: 1 }
            });
            await makeInternal(tx, userId);

            expect((await read(tx, '2031-02')).counts?.principals).toEqual({
                ...NOTHING,
                planChanges: NO_PLAN_CHANGES
            });
        });
    });
});

it('reads coverage and counts in one snapshot while the relay runs', async () => {
    const db = getServiceTestDb();
    // Leftovers of files that already ended in this worker.
    await db.delete(integrationFacts);
    const { userId } = await seedCoverageUser(db);
    const { subscriptionId: id } = await seedCoverageSubscription(db, {
        userId,
        vertical: 'accommodation',
        ...(await seedCoveragePlanVersion(db, 'accommodation')),
        status: 'PENDING_AUTHORIZATION',
        createdAt: new Date(Date.now() - 60 * 86_400_000)
    });
    /** The change and its translation, both committed; waits for older transactions to end. */
    const commitMove = async (status: string): Promise<void> => {
        await db.update(subscriptions).set({ status }).where(eq(subscriptions.id, id));
        await vi.waitFor(
            async () => {
                await translateIntegrationFacts({ ...production, rowIds: [id] });
                const left = await db
                    .select({ id: integrationFacts.id })
                    .from(integrationFacts)
                    .where(eq(integrationFacts.rowId, id));
                expect(left).toEqual([]);
            },
            { timeout: 20_000, interval: 100 }
        );
    };
    const signups = async () => {
        const movement = await readSubscriptionMovement(
            { actor },
            { clock: { now: () => new Date(Date.now() + 1000) } }
        );
        expect(movement.complete).toBe(true);
        return movement.counts?.principals.signups ?? 0;
    };
    await commitMove('PENDING_AUTHORIZATION');
    const before = await signups();

    between.run = () => commitMove('ACTIVE');
    const during = await signups();
    between.run = null;

    expect(during).toBe(before);
    expect(await signups()).toBe(before + 1);
    await db.update(subscriptions).set({ status: 'CANCELLED' }).where(eq(subscriptions.id, id));
    await makeInternal(db, userId);
});

describe('who and what may ask', () => {
    it('refuses without the permission, and a month that is not one', async () => {
        await alone(async (tx) => {
            await expect(
                readSubscriptionMovement(
                    { actor: { ...actor, permissions: [] } },
                    { clock: { now: () => NOW }, executor: tx }
                )
            ).rejects.toMatchObject({ code: 'FORBIDDEN' });
            for (const month of ['2031-13', '2031-2', '2031-04'])
                await expect(read(tx, month)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
        });
    });
});
