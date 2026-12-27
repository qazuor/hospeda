/** HOS-3733: every way a subscription ends is counted once, or is no loss at all. */
import { type DrizzleClient, SUBSCRIPTION_STATUSES } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';
import { DIRECT_CANCELLATION_ORIGINS } from '../../../src/services/billing/subscription/cancel-direct-subscription.service.js';
import { REVOCATION_ORIGINS } from '../../../src/services/billing/subscription/revocation-reading.js';
import { cutSuccessorWrites } from '../../../src/services/billing/subscription/successor-cut-writes.js';
import { closeServiceTestPool } from './helpers.js';
import { seedRecurringAddon } from './support/insights-money-fixtures.js';
import {
    alone,
    FEBRUARY,
    JANUARY,
    move,
    NO_PLAN_CHANGES,
    NOTHING,
    read,
    relay,
    seedMoved,
    succeed
} from './support/insights-movement-fixtures.js';

afterAll(closeServiceTestPool);

describe('AC-F7a-7.9: every cancellation counts once, whatever status it left', () => {
    /** Every status there is: a new one does not compile until it says where it counts. */
    const COUNTED_AS = {
        ACTIVE: 'cancelled',
        GRACE_PERIOD: 'cancelled',
        CANCEL_SCHEDULED: 'cancelled',
        SUSPENDED: 'cancelledWhileStopped',
        PAUSED: 'cancelledWhileStopped',
        PENDING_AUTHORIZATION: null,
        ABANDONED: null,
        CHARGE_DECLINED: null,
        CANCELLED: null
    } as const satisfies Record<(typeof SUBSCRIPTION_STATUSES)[number], string | null>;
    const origins = SUBSCRIPTION_STATUSES.filter((status) => status !== 'CANCELLED');

    /** What February says when a subscription in `from` is cancelled in it. */
    const cancelledFrom = async (
        tx: DrizzleClient,
        from: string,
        succession: 'NONE' | 'REPLACED' | 'CUT' = 'NONE'
    ) => {
        const other = await seedMoved(tx, [['ACTIVE', JANUARY]]);
        const { id } = await seedMoved(
            tx,
            from === 'PENDING_AUTHORIZATION' ? [] : [[from, JANUARY]],
            {
                succeedsId: succession === 'CUT' ? other.id : undefined
            }
        );
        if (succession === 'REPLACED') await succeed(tx, id, other.id, FEBRUARY);
        else await move(tx, id, 'CANCELLED', FEBRUARY);
        const { planChanges: _planChanges, ...statuses } =
            (await read(tx, '2031-02')).counts?.principals ?? {};
        return statuses;
    };

    it.each(origins)('from %s', async (from) => {
        const field = COUNTED_AS[from];
        await alone(async (tx) => {
            expect(await cancelledFrom(tx, from)).toEqual({
                ...NOTHING,
                ...(field ? { [field]: 1 } : {})
            });
        });
        for (const succession of ['REPLACED', 'CUT'] as const)
            await alone(async (tx) => {
                expect(await cancelledFrom(tx, from, succession)).toEqual(NOTHING);
            });
    });

    it('leaves out no status the cancelling services accept', () => {
        for (const origin of [...DIRECT_CANCELLATION_ORIGINS, ...REVOCATION_ORIGINS])
            expect(COUNTED_AS[origin]).not.toBeNull();
    });

    it('counts once a pause cancelled with credit left, when its service ends', async () => {
        await alone(async (tx) => {
            await seedMoved(tx, [
                ['PAUSED', JANUARY],
                ['CANCEL_SCHEDULED', FEBRUARY],
                ['CANCELLED', FEBRUARY]
            ]);

            expect((await read(tx, '2031-02')).counts?.principals).toMatchObject({
                cancelled: 1,
                cancelledWhileStopped: 0
            });
        });
    });

    it('tells an add-on cancelled while paused apart too', async () => {
        await alone(async (tx) => {
            const { userId } = await seedMoved(tx, [['ACTIVE', JANUARY]]);
            const addon = await seedRecurringAddon(tx, {
                userId,
                price: 100_000,
                status: 'PAUSED'
            });
            await relay(tx, JANUARY);
            await move(tx, addon, 'CANCELLED', FEBRUARY);

            expect((await read(tx, '2031-02')).counts?.addons).toEqual({
                ...NOTHING,
                cancelledWhileStopped: 1
            });
        });
    });

    it('does not lose a customer when a chargeback cuts the successor', async () => {
        await alone(async (tx) => {
            const old = await seedMoved(tx, [['ACTIVE', JANUARY]]);
            const next = await seedMoved(tx, [['ACTIVE', FEBRUARY]], {
                userId: old.userId,
                succeedsId: old.id
            });
            await move(tx, old.id, 'SUSPENDED', FEBRUARY);
            const unexpected = async () => {
                throw new Error('unexpected add-on read');
            };
            const cut = await cutSuccessorWrites(
                { predecessorSubscriptionId: old.id, tx },
                {
                    clock: { now: () => FEBRUARY },
                    orphanhood: { addonPolicy: unexpected, listing: unexpected }
                }
            );
            await relay(tx, FEBRUARY);

            expect(cut).toMatchObject({
                outcome: 'CUT',
                successorId: next.id,
                from: 'ACTIVE',
                to: 'CANCELLED'
            });
            expect((await read(tx, '2031-02')).counts?.principals).toEqual({
                ...NOTHING,
                suspended: 1,
                planChanges: NO_PLAN_CHANGES
            });
        });
    });
});
