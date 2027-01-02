import { type DrizzleClient, eq, subscriptionPauses, subscriptions } from '@repo/db';
import { SUBSCRIBER_SITUATIONS } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { readSubscriberPopulation } from '../../../src/index.js';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers.js';
import {
    seedCoveragePlanVersion,
    seedCoverageSubscription,
    seedCoverageUser
} from './support/coverage-fixtures.js';
import { seedInsightsPrincipal, seedInsightsPrincipals } from './support/insights-fixtures.js';
import {
    hideCommittedAccounts,
    makeInternal,
    seedRecurringAddon
} from './support/insights-money-fixtures.js';
import { seedInsightsTrial } from './support/insights-trial-fixtures.js';
import { seedPermanentGrant } from './support/permanent-grant-fixtures.js';

const unpriced = vi.hoisted(() => new Set<string>());

// The schema does not let a plan be without a price: agreements will bring the first ones.
vi.mock('../../../src/services/billing/insights/price-subscriptions.js', async (original) => {
    const module =
        await original<
            typeof import('../../../src/services/billing/insights/price-subscriptions.js')
        >();
    return {
        ...module,
        priceSubscriptions: async (input: Parameters<typeof module.priceSubscriptions>[0]) => {
            const prices = new Map(await module.priceSubscriptions(input));
            for (const id of unpriced) prices.set(id, { kind: 'UNPRICED', reason: 'UNKNOWN_KIND' });
            return prices;
        }
    };
});

afterEach(() => unpriced.clear());
afterAll(closeServiceTestPool);

const NOW = new Date('2026-12-15T15:00:00.000Z');
const TOMORROW = new Date('2026-12-16T15:00:00.000Z');
const YESTERDAY = new Date('2026-12-14T15:00:00.000Z');
const STARTED = new Date('2026-12-01T15:00:00.000Z');

const read = (tx: DrizzleClient, includeInternal?: boolean) =>
    readSubscriberPopulation({ includeInternal, executor: tx }, { clock: { now: () => NOW } });

/** Runs a case that sees only the accounts it seeds. */
async function alone(run: (tx: DrizzleClient) => Promise<void>): Promise<void> {
    await withServiceTestTransaction(async (tx) => {
        await hideCommittedAccounts(tx);
        await run(tx);
    });
}

/** The situations of one customer, by vertical. */
async function situationsOf(tx: DrizzleClient, userId: string) {
    const { rows } = await read(tx);
    return rows
        .filter((row) => row.userId === userId)
        .map((row) => [row.vertical, row.situation])
        .sort();
}

async function pause(
    tx: DrizzleClient,
    subscriptionId: string,
    reason: 'COURTESY' | 'CUSTOMER_REQUEST',
    ended = false
): Promise<void> {
    await tx.insert(subscriptionPauses).values({
        subscriptionId,
        reason,
        startsAt: STARTED,
        actualEndAt: ended ? YESTERDAY : null
    });
}

/** One more principal for a customer in accommodation, cancelled unless told otherwise. */
async function seedExtraPrincipal(
    tx: DrizzleClient,
    userId: string,
    input: { readonly status?: string; readonly createdAt?: Date } = {}
): Promise<string> {
    const plan = await seedCoveragePlanVersion(tx, 'accommodation');
    const { subscriptionId } = await seedCoverageSubscription(tx, {
        userId,
        vertical: 'accommodation',
        ...plan,
        status: input.status ?? 'CANCELLED',
        createdAt: input.createdAt
    });
    return subscriptionId;
}

describe('AC-F7a-2.1: one row per customer and vertical, with the first situation', () => {
    it('gives each situation, and each one beats all those after it', async () => {
        await alone(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const seen: string[] = [];
            const note = async (): Promise<void> => {
                const situations = await situationsOf(tx, userId);
                expect(situations).toHaveLength(1);
                seen.push(String(situations[0]?.[1]));
            };
            const setStatus = async (id: string, status: string): Promise<void> => {
                await tx.update(subscriptions).set({ status }).where(eq(subscriptions.id, id));
            };

            // From the weakest up, keeping everything seeded before.
            await seedExtraPrincipal(tx, userId);
            await note();
            await seedRecurringAddon(tx, { userId, price: 200_000 });
            await note();
            await seedInsightsTrial(tx, {
                userId,
                clock: { startedAt: STARTED, endsAt: TOMORROW }
            });
            await note();
            await seedPermanentGrant(tx, {
                beneficiaryUserId: userId,
                grantedBy: userId,
                anchors: [{ vertical: 'accommodation' }]
            });
            await note();
            const id = await seedExtraPrincipal(tx, userId, { status: 'CANCEL_SCHEDULED' });
            await note();
            await setStatus(id, 'PAUSED');
            await pause(tx, id, 'COURTESY', true);
            await pause(tx, id, 'CUSTOMER_REQUEST');
            await note();
            await tx
                .update(subscriptionPauses)
                .set({ actualEndAt: YESTERDAY })
                .where(eq(subscriptionPauses.subscriptionId, id));
            await pause(tx, id, 'COURTESY');
            await note();
            await setStatus(id, 'SUSPENDED');
            await note();
            await setStatus(id, 'GRACE_PERIOD');
            await note();
            await setStatus(id, 'ACTIVE');
            await note();

            expect(seen).toEqual(
                [...SUBSCRIBER_SITUATIONS]
                    // Those two need an unpriced title and an agreement, seeded elsewhere.
                    .filter(
                        (situation) =>
                            situation !== 'PRICE_UNKNOWN' && situation !== 'VIA_AGREEMENT'
                    )
                    .reverse()
            );
        });
    });

    it('takes the strongest of two titles that are both alive', async () => {
        await alone(async (tx) => {
            const old = await seedInsightsPrincipal(tx, { status: 'SUSPENDED' });
            const signup = await seedCoverageSubscription(tx, {
                userId: old.userId,
                vertical: 'accommodation',
                ...(await seedCoveragePlanVersion(tx, 'accommodation')),
                status: 'PAUSED',
                succeedsId: old.id
            });

            const { rows } = await read(tx);

            expect(rows).toHaveLength(1);
            expect(rows[0]).toMatchObject({
                situation: 'UNPAID',
                title: { subscriptionId: old.id }
            });
            expect(signup.subscriptionId).not.toBe(old.id);
        });
    });

    it('says a charging title has no known price, and still lists its line', async () => {
        await alone(async (tx) => {
            const agreed = await seedInsightsPrincipal(tx, { status: 'GRACE_PERIOD' });
            unpriced.add(agreed.id);
            await tx
                .update(subscriptions)
                .set({ nextChargeAt: TOMORROW })
                .where(eq(subscriptions.id, agreed.id));

            const { rows } = await read(tx);

            expect(rows).toEqual([
                expect.objectContaining({
                    situation: 'PRICE_UNKNOWN',
                    annualMinor: 0,
                    charging: [
                        {
                            subscriptionId: agreed.id,
                            status: 'GRACE_PERIOD',
                            kind: 'PLAN',
                            amountMinor: null,
                            everyMonths: null,
                            cycle: null,
                            currency: null,
                            nextChargeAt: TOMORROW
                        }
                    ]
                })
            ]);
        });
    });

    it('shows the newest of two cancelled titles', async () => {
        await alone(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const created = (day: number) => new Date(Date.UTC(2026, 5, day));
            await seedExtraPrincipal(tx, userId, { createdAt: created(1) });
            const newest = await seedExtraPrincipal(tx, userId, { createdAt: created(20) });
            await seedExtraPrincipal(tx, userId, { createdAt: created(10) });

            const { rows } = await read(tx);

            expect(rows.map((row) => row.title?.subscriptionId)).toEqual([newest]);
        });
    });

    it('leaves unfinished signups apart', async () => {
        await alone(async (tx) => {
            const signups = [];
            for (const status of ['PENDING_AUTHORIZATION', 'ABANDONED', 'CHARGE_DECLINED'])
                signups.push(await seedInsightsPrincipal(tx, { status }));

            const { rows, unfinishedSignups } = await read(tx);

            expect(rows).toEqual([]);
            expect(unfinishedSignups.map((row) => row.subscriptionId).sort()).toEqual(
                signups.map((row) => row.id).sort()
            );
        });
    });
});

describe('AC-F7a-2.2: a customer who pays in two verticals', () => {
    it('is one row in each and one person', async () => {
        await alone(async (tx) => {
            const { userId } = await seedInsightsPrincipal(tx, { amountMinor: 1_000_000 });
            await seedCoverageSubscription(tx, {
                userId,
                vertical: 'experience',
                ...(await seedCoveragePlanVersion(tx, 'experience')),
                status: 'ACTIVE'
            });
            await seedRecurringAddon(tx, { userId, price: 600_000, cycle: 'quarterly' });

            const { rows } = await read(tx);

            const paying = rows.filter((row) => row.situation === 'PAYING');
            expect(paying.map((row) => row.vertical).sort()).toEqual([
                'accommodation',
                'experience'
            ]);
            expect(new Set(paying.map((row) => row.userId)).size).toBe(1);
            const home = rows.find((row) => row.vertical === 'accommodation');
            expect(home?.annualMinor).toBe(14_400_000);
            expect(home?.charging.map((line) => [line.kind, line.amountMinor]).sort()).toEqual([
                ['ADDON', 600_000],
                ['PLAN', 1_000_000]
            ]);
        });
    });
});

describe('AC-F7a-2.3: a trial past its end', () => {
    it('is not in trial, even before the cron runs', async () => {
        await alone(async (tx) => {
            const { userId: running } = await seedCoverageUser(tx);
            const { userId: ended } = await seedCoverageUser(tx);
            const { userId: endingNow } = await seedCoverageUser(tx);
            const seedTrial = (userId: string, endsAt: Date) =>
                seedInsightsTrial(tx, { userId, clock: { startedAt: STARTED, endsAt } });
            await seedTrial(running, TOMORROW);
            await seedTrial(ended, YESTERDAY);
            await seedTrial(endingNow, NOW);

            const { rows } = await read(tx);

            expect(rows).toEqual([
                {
                    userId: running,
                    vertical: 'accommodation',
                    situation: 'TRIAL',
                    internal: false,
                    agreementId: null,
                    title: null,
                    charging: [],
                    annualMinor: 0
                }
            ]);
        });
    });
});

it('does not cover anyone with a revoked permanent grant', async () => {
    await alone(async (tx) => {
        const { userId } = await seedCoverageUser(tx);
        await seedPermanentGrant(tx, {
            beneficiaryUserId: userId,
            grantedBy: userId,
            anchors: [{ vertical: 'accommodation' }],
            revoked: true
        });

        expect((await read(tx)).rows).toEqual([]);
    });
});

describe('AC-F7a-1.5: team accounts', () => {
    it('come in only on request and marked, whatever puts them there', async () => {
        await alone(async (tx) => {
            const payer = await seedInsightsPrincipal(tx);
            const { userId: granted } = await seedCoverageUser(tx);
            const { userId: trying } = await seedCoverageUser(tx);
            await seedPermanentGrant(tx, {
                beneficiaryUserId: granted,
                grantedBy: granted,
                anchors: [{ vertical: 'accommodation' }]
            });
            await seedInsightsTrial(tx, {
                userId: trying,
                clock: { startedAt: STARTED, endsAt: TOMORROW }
            });
            const team = [payer.userId, granted, trying];
            for (const userId of team) await makeInternal(tx, userId);

            expect((await read(tx)).rows).toEqual([]);
            const marked = (await read(tx, true)).rows.filter((row) => team.includes(row.userId));
            expect(marked.map((row) => [row.situation, row.internal]).sort()).toEqual([
                ['PAYING', true],
                ['PERMANENT_GRANT', true],
                ['TRIAL', true]
            ]);
        });
    });
});

describe('AC-F7a-3.2: whoever is not being charged has no next charge', () => {
    it('ignores the old date a row may keep', async () => {
        await alone(async (tx) => {
            const expected: Record<string, Date | null> = {};
            for (const status of [
                'ACTIVE',
                'GRACE_PERIOD',
                'PAUSED',
                'SUSPENDED',
                'CANCEL_SCHEDULED',
                'CANCELLED'
            ]) {
                const { id } = await seedInsightsPrincipal(tx, { status });
                await tx
                    .update(subscriptions)
                    .set({ nextChargeAt: TOMORROW })
                    .where(eq(subscriptions.id, id));
                expected[status] =
                    status === 'ACTIVE' || status === 'GRACE_PERIOD' ? TOMORROW : null;
            }

            const { rows } = await read(tx);

            expect(
                Object.fromEntries(rows.map(({ title }) => [title?.status, title?.nextChargeAt]))
            ).toEqual(expected);
            expect(rows.flatMap((row) => row.charging).map((line) => line.nextChargeAt)).toEqual([
                TOMORROW,
                TOMORROW
            ]);
        });
    });
});

it('reads many customers with as many queries as one', async () => {
    await alone(async (tx) => {
        const first = await seedInsightsPrincipal(tx);
        const select = vi.spyOn(tx, 'select');
        await read(tx);
        const queriesForOne = select.mock.calls.length;
        await seedInsightsPrincipals(tx, { like: first, count: 50 });
        select.mockClear();

        const { rows } = await read(tx);

        expect(rows).toHaveLength(51);
        expect(select.mock.calls.length).toBe(queriesForOne);
    });
});
