/**
 * HOS-3733: nobody who leaves is lost or counted twice, and a change of plan is only a change once
 * the new subscription replaced the old one. The succession closes through the real closer.
 */
import { type DrizzleClient, eq, subscriptions } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';
import { createSuccessionCloser } from '../../../src/services/billing/subscription/succession-closer.service.js';
import { closeServiceTestPool } from './helpers.js';
import {
    alone,
    FEBRUARY,
    JANUARY,
    MARCH,
    move,
    read,
    relay,
    seedMoved
} from './support/insights-movement-fixtures.js';

afterAll(closeServiceTestPool);

const closer = createSuccessionCloser({ clock: { now: () => FEBRUARY } });

/** The subscription a customer left, and how it counts when nothing replaced it. */
const ORIGINS = [
    ['ACTIVE', 'cancelled'],
    ['GRACE_PERIOD', 'cancelled'],
    ['CANCEL_SCHEDULED', 'cancelled'],
    ['SUSPENDED', 'cancelledWhileStopped'],
    ['PAUSED', 'cancelledWhileStopped']
] as const;

/** What the new subscription goes through before and after the old one closes. */
const SUCCESSORS = [
    { name: 'none', before: null, after: [], replaced: false },
    { name: 'active', before: 'ACTIVE', after: [], replaced: true },
    { name: 'activated later', before: null, after: ['ACTIVE'], replaced: true },
    { name: 'still pending', before: null, after: [], replaced: false },
    { name: 'abandoned', before: null, after: ['ABANDONED'], replaced: false },
    { name: 'declined unpaid', before: null, after: ['CHARGE_DECLINED'], replaced: false },
    { name: 'declined', before: 'ACTIVE', after: ['CHARGE_DECLINED'], replaced: false },
    { name: 'suspended later', before: 'ACTIVE', after: ['SUSPENDED'], replaced: true }
] as const;
const JOURNEYS = ORIGINS.flatMap(([from, field]) =>
    SUCCESSORS.map((successor) => ({ from, field, ...successor }))
);
type Journey = (typeof JOURNEYS)[number];

/** Cancels `id` in February and closes its succession, as every cancelling service does. */
async function cancelAndClose(tx: DrizzleClient, id: string, status = 'CANCELLED'): Promise<void> {
    await tx.update(subscriptions).set({ status }).where(eq(subscriptions.id, id));
    await closer.closeSuccession({ predecessorSubscriptionId: id, tx });
    await relay(tx, FEBRUARY);
}

/** A customer since January who leaves the subscription in February. */
async function walk(tx: DrizzleClient, journey: Journey): Promise<void> {
    const old = await seedMoved(tx, [['ACTIVE', JANUARY]]);
    if (journey.from !== 'ACTIVE') await move(tx, old.id, journey.from, JANUARY);
    const next =
        journey.name === 'none'
            ? null
            : await seedMoved(tx, journey.before ? [[journey.before, FEBRUARY]] : [], {
                  userId: old.userId,
                  succeedsId: old.id
              });
    await cancelAndClose(tx, old.id);
    if (next) for (const status of journey.after) await move(tx, next.id, status, MARCH);
}

/** February and March together: who came, who left and who changed plan. */
async function totals(tx: DrizzleClient) {
    const sum = { signups: 0, cancelled: 0, cancelledWhileStopped: 0, planChanges: 0 };
    for (const month of ['2031-02', '2031-03']) {
        const { counts } = await read(tx, month);
        if (!counts) throw new Error(`${month} is not covered`);
        const { signups, cancelled, cancelledWhileStopped, planChanges } = counts.principals;
        sum.signups += signups;
        sum.cancelled += cancelled;
        sum.cancelledWhileStopped += cancelledWhileStopped;
        sum.planChanges += Object.values(planChanges).reduce((total, n) => total + n, 0);
    }
    return sum;
}

const expected = (journeys: readonly Journey[]) => ({
    signups: 0,
    cancelled: journeys.filter((one) => !one.replaced && one.field === 'cancelled').length,
    cancelledWhileStopped: journeys.filter(
        (one) => !one.replaced && one.field === 'cancelledWhileStopped'
    ).length,
    planChanges: journeys.filter((one) => one.replaced).length
});

describe('AC-F7a-7.9 and 7.10: whoever leaves counts once, and so does whoever changes plan', () => {
    it.each(JOURNEYS)('from $from, new one $name', async (journey) => {
        await alone(async (tx) => {
            await walk(tx, journey);

            expect(await totals(tx)).toEqual(expected([journey]));
        });
    });

    it('adds up over all of them at once', async () => {
        await alone(async (tx) => {
            for (const journey of JOURNEYS) await walk(tx, journey);

            expect(await totals(tx)).toEqual(expected(JOURNEYS));
        });
    });

    it('is a loss while the new one waits, and a change once it starts', async () => {
        await alone(async (tx) => {
            const old = await seedMoved(tx, [['SUSPENDED', JANUARY]]);
            const next = await seedMoved(tx, [], { userId: old.userId, succeedsId: old.id });
            await cancelAndClose(tx, old.id);
            const february = async () => {
                const { counts } = await read(tx, '2031-02');
                return {
                    lost: counts?.principals.cancelledWhileStopped,
                    upgrades: counts?.principals.planChanges.upgrades
                };
            };
            expect(await february()).toEqual({ lost: 1, upgrades: 0 });

            await move(tx, next.id, 'ACTIVE', MARCH);

            expect(await february()).toEqual({ lost: 0, upgrades: 1 });
        });
    });
});

describe('AC-F7a-7.9: a signup whose first charge is declined', () => {
    const NOBODY = { signups: 0, cancelled: 0, cancelledWhileStopped: 0, planChanges: 0 };

    it('is no signup, until a later try is charged', async () => {
        await alone(async (tx) => {
            await seedMoved(tx, [['ACTIVE', JANUARY]]);
            const { userId } = await seedMoved(tx, [
                ['ACTIVE', FEBRUARY],
                ['CHARGE_DECLINED', FEBRUARY]
            ]);
            expect(await totals(tx)).toEqual(NOBODY);

            await seedMoved(tx, [['ACTIVE', MARCH]], { userId });

            expect(await totals(tx)).toEqual({ ...NOBODY, signups: 1 });
        });
    });

    it('counts once if the same subscription is active again', async () => {
        await alone(async (tx) => {
            await seedMoved(tx, [['ACTIVE', JANUARY]]);
            await seedMoved(tx, [
                ['ACTIVE', FEBRUARY],
                ['CHARGE_DECLINED', FEBRUARY],
                ['ACTIVE', MARCH]
            ]);

            expect(await totals(tx)).toEqual({ ...NOBODY, signups: 1 });
        });
    });

    it('makes the one that replaces it a signup, not a change of plan', async () => {
        await alone(async (tx) => {
            await seedMoved(tx, [['ACTIVE', JANUARY]]);
            const declined = await seedMoved(tx, [['ACTIVE', FEBRUARY]]);
            const next = await seedMoved(tx, [], {
                userId: declined.userId,
                succeedsId: declined.id
            });
            await cancelAndClose(tx, declined.id, 'CHARGE_DECLINED');
            expect(await totals(tx)).toEqual(NOBODY);

            await move(tx, next.id, 'ACTIVE', MARCH);

            expect(await totals(tx)).toEqual({ ...NOBODY, signups: 1 });
        });
    });
});
