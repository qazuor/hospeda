import { type DrizzleClient, eq, users } from '@repo/db';
import { PermissionEnum, RoleEnum, TrialStatusEnum, VerticalEnum } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import { type ListTrialsQuery, listTrials } from '../../../src/index.js';
import { seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers.js';
import { joinChildren } from './support/agreement-insights-fixtures.js';
import {
    seedCoveragePlanVersion,
    seedCoverageSubscription,
    seedCoverageUser
} from './support/coverage-fixtures.js';
import { seedInsightsPrincipal } from './support/insights-fixtures.js';
import {
    hideCommittedAccounts,
    makeInternal,
    seedMoneyManualPayment,
    seedMoneyPayment
} from './support/insights-money-fixtures.js';
import { seedInsightsTrial } from './support/insights-trial-fixtures.js';

afterAll(closeServiceTestPool);

/** 22:00 of December 15 in Argentina: already the 16th in UTC. */
const NOW = new Date('2026-12-16T01:00:00.000Z');
const STARTED = new Date('2026-12-01T15:00:00.000Z');
const actor = {
    id: crypto.randomUUID(),
    roles: [RoleEnum.ADMIN],
    permissions: [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT]
};

const list = (tx: DrizzleClient, query: ListTrialsQuery = {}) =>
    listTrials({ actor, ...query }, { clock: { now: () => NOW }, executor: tx });

async function alone(run: (tx: DrizzleClient) => Promise<void>): Promise<void> {
    await withServiceTestTransaction(async (tx) => {
        await hideCommittedAccounts(tx);
        await run(tx);
    });
}

/** A new customer with a trial ending at the given instant. */
async function seedTrial(
    tx: DrizzleClient,
    endsAt: string,
    input: { readonly status?: TrialStatusEnum; readonly vertical?: string } = {}
) {
    const { userId } = await seedCoverageUser(tx);
    const id = await seedInsightsTrial(tx, {
        userId,
        ...input,
        clock: { startedAt: STARTED, endsAt: new Date(endsAt) }
    });
    return { id, userId };
}

describe('AC-F7a-6.1: the trials about to end', () => {
    it('takes from now to the end of the seventh day in Argentina, the closest first', async () => {
        await alone(async (tx) => {
            const outside = await seedTrial(tx, '2026-12-23T03:00:00.000Z');
            const seventhDay = await seedTrial(tx, '2026-12-23T02:59:59.999Z');
            const tomorrow = await seedTrial(tx, '2026-12-16T03:00:00.000Z');
            const today = await seedTrial(tx, '2026-12-16T02:59:59.999Z');
            await seedTrial(tx, '2026-12-16T00:59:59.999Z');
            await seedTrial(tx, '2026-12-17T15:00:00.000Z', {
                status: TrialStatusEnum.TRIAL_CONVERTED
            });

            const week = await list(tx, { window: '7d' });
            const day = await list(tx, { window: 'today' });
            const active = await list(tx, { state: 'ACTIVE' });

            expect(week.items.map((row) => [row.id, row.daysLeft])).toEqual([
                [today.id, 0],
                [tomorrow.id, 1],
                [seventhDay.id, 7]
            ]);
            expect(week.total).toBe(3);
            expect(day.items.map((row) => row.id)).toEqual([today.id]);
            expect(active.items.at(-1)?.id).toBe(outside.id);
            expect(active.total).toBe(4);
        });
    });

    it('takes the calendar month in Argentina', async () => {
        await alone(async (tx) => {
            const inside = await seedTrial(tx, '2027-01-01T02:59:59.999Z');
            await seedTrial(tx, '2027-01-01T03:00:00.000Z');

            const { items } = await list(tx, { window: 'month' });

            expect(items.map((row) => row.id)).toEqual([inside.id]);
        });
    });
});

describe('AC-F7a-6.2: a trial with no clock', () => {
    it('is not listed', async () => {
        await alone(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            await seedInsightsTrial(tx, { userId, clock: null });

            expect(await list(tx)).toEqual({ items: [], total: 0 });
            expect((await list(tx, { state: 'CONVERTED' })).total).toBe(0);
        });
    });
});

describe('AC-F7a-2.3: a trial past its end that the cron did not close', () => {
    it('is expired, along with the closed ones, the last to end first', async () => {
        await alone(async (tx) => {
            const running = await seedTrial(tx, '2026-12-20T15:00:00.000Z');
            const closed = await seedTrial(tx, '2026-12-10T15:00:00.000Z', {
                status: TrialStatusEnum.TRIAL_EXPIRED
            });
            const late = await seedTrial(tx, NOW.toISOString());

            const all = await list(tx);

            expect(all.items.map((row) => [row.id, row.state, row.daysLeft])).toEqual([
                [running.id, 'ACTIVE', 5],
                [late.id, 'EXPIRED', null],
                [closed.id, 'EXPIRED', null]
            ]);
            expect((await list(tx, { state: 'EXPIRED' })).items.map((row) => row.id)).toEqual([
                late.id,
                closed.id
            ]);
        });
    });
});

describe('AC-F7a-1.5: team accounts', () => {
    it('appear only on request, marked, also when searching', async () => {
        await alone(async (tx) => {
            const { userId, id } = await seedTrial(tx, '2026-12-20T15:00:00.000Z');
            const q = `team-${userId}`;
            await tx.update(users).set({ displayName: q }).where(eq(users.id, userId));
            await makeInternal(tx, userId);

            expect(await list(tx, { q })).toEqual({ items: [], total: 0 });
            const { items, total } = await list(tx, { q, includeInternal: true });
            expect(total).toBe(1);
            expect(items[0]).toMatchObject({ id, customer: { id: userId, internal: true } });
        });
    });
});

describe('when the customer paid', () => {
    it('is the first paid period of a plan in that vertical since the trial began', async () => {
        await alone(async (tx) => {
            const paid = new Date('2026-12-12T15:00:00.000Z');
            const later = new Date('2026-12-14T15:00:00.000Z');
            const byCard = await seedInsightsPrincipal(tx);
            for (const at of [new Date('2026-11-20T15:00:00.000Z'), later, paid])
                await seedMoneyPayment(tx, {
                    subscriptionId: byCard.id,
                    factAt: at,
                    coveredAt: at
                });
            const byTransfer = await seedInsightsPrincipal(tx);
            await seedMoneyManualPayment(tx, {
                subscriptionId: byTransfer.id,
                registeredBy: byTransfer.userId,
                registeredAt: paid,
                covers: true
            });
            const elsewhere = await seedCoverageUser(tx);
            const { subscriptionId } = await seedCoverageSubscription(tx, {
                userId: elsewhere.userId,
                vertical: 'experience',
                ...(await seedCoveragePlanVersion(tx, 'experience')),
                status: 'ACTIVE'
            });
            await seedMoneyPayment(tx, { subscriptionId, factAt: paid, coveredAt: paid });
            const onlyAddon = await seedCoverageUser(tx);
            const complement = await seedCoverageSubscription(tx, {
                userId: onlyAddon.userId,
                vertical: 'accommodation',
                ...(await seedCoveragePlanVersion(tx, 'accommodation')),
                status: 'ACTIVE',
                class: 'COMPLEMENTO'
            });
            await seedMoneyPayment(tx, {
                subscriptionId: complement.subscriptionId,
                factAt: paid,
                coveredAt: paid
            });
            for (const { userId } of [byCard, byTransfer, elsewhere, onlyAddon])
                await seedInsightsTrial(tx, {
                    userId,
                    status: TrialStatusEnum.TRIAL_CONVERTED,
                    clock: { startedAt: STARTED, endsAt: new Date('2026-12-15T15:00:00.000Z') }
                });

            const { items } = await list(tx, { state: 'CONVERTED' });

            const paidAt = new Map(items.map((row) => [row.customer.id, row.paidAt]));
            expect(paidAt.get(byCard.userId)).toEqual(paid);
            expect(paidAt.get(byTransfer.userId)).toEqual(paid);
            expect(paidAt.get(elsewhere.userId)).toBeNull();
            expect(paidAt.get(onlyAddon.userId)).toBeNull();
        });
    });
});

describe('the query', () => {
    it('filters by vertical and pages without repeating', async () => {
        await alone(async (tx) => {
            const same = '2026-12-20T15:00:00.000Z';
            const seeded = [await seedTrial(tx, same), await seedTrial(tx, same)];
            const other = await seedTrial(tx, same, { vertical: 'experience' });

            const ids: string[] = [];
            for (const page of [1, 2]) {
                const { items, total } = await list(tx, {
                    vertical: VerticalEnum.ACCOMMODATION,
                    page,
                    pageSize: 1
                });
                expect(total).toBe(2);
                ids.push(...items.map((row) => row.id));
            }

            expect(ids).toEqual(seeded.map((row) => row.id).sort());
            expect(ids).not.toContain(other.id);
        });
    });

    it('refuses without the permission, and what it does not know', async () => {
        await alone(async (tx) => {
            const ports = { clock: { now: () => NOW }, executor: tx };
            await expect(
                listTrials({ actor: { ...actor, permissions: [] } }, ports)
            ).rejects.toMatchObject({ code: 'FORBIDDEN' });
            await expect(list(tx, { window: '30d' as never })).rejects.toMatchObject({
                code: 'VALIDATION_ERROR'
            });
        });
    });
});

describe('AC-23.6: when a trial was paid by an agreement', () => {
    it('names the first payer credit since the child joined, in its vertical only', async () => {
        await alone(async (tx) => {
            const joined = new Date('2026-12-05T15:00:00.000Z');
            const first = new Date('2026-12-08T15:00:00.000Z');
            const clock = { startedAt: STARTED, endsAt: new Date('2026-12-15T15:00:00.000Z') };
            const seedAgreed = async (vertical: 'accommodation' | 'venue') => {
                const agreement = await seedAgreement({ tx, lines: [{ vertical }] });
                await joinChildren(tx, agreement.childIds, joined);
                await seedInsightsTrial(tx, {
                    userId: agreement.userId,
                    status: TrialStatusEnum.TRIAL_CONVERTED,
                    clock
                });
                return agreement;
            };
            const own = await seedAgreed('accommodation');
            for (const at of [new Date('2026-12-03T15:00:00.000Z'), first, new Date(NOW)])
                await seedMoneyPayment(tx, {
                    subscriptionId: own.payerId,
                    factAt: at,
                    coveredAt: at
                });
            const elsewhere = await seedAgreed('venue');
            await seedMoneyPayment(tx, {
                subscriptionId: elsewhere.payerId,
                factAt: first,
                coveredAt: first
            });
            const unallocated = await seedAgreed('accommodation');
            await seedMoneyManualPayment(tx, {
                subscriptionId: unallocated.payerId,
                registeredBy: unallocated.userId,
                registeredAt: first,
                entry: 'UNALLOCATED',
                covers: false
            });

            const { items, total } = await list(tx, { state: 'CONVERTED' });

            const paidAt = new Map(items.map((row) => [row.customer.id, row.paidAt]));
            expect(total).toBe(3);
            expect(paidAt.get(own.userId)).toEqual(first);
            expect(paidAt.get(elsewhere.userId)).toBeNull();
            expect(paidAt.get(unallocated.userId)).toBeNull();
        });
    });
});
