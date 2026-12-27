import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ results: [] as unknown[][], select: vi.fn() }));
vi.mock('@repo/db', async (importOriginal) => {
    /** A query that ignores its clauses and answers the next prepared result. */
    const query = (rows: unknown[]) => {
        const chain: Record<string, unknown> = {};
        for (const clause of ['from', 'innerJoin', 'leftJoin', 'where', 'orderBy', 'groupBy'])
            chain[clause] = () => Object.assign(Promise.resolve(rows), chain);
        return chain;
    };
    return {
        ...(await importOriginal<typeof import('@repo/db')>()),
        getDb: () => ({
            select: () => {
                mocks.select();
                return query(mocks.results.shift() ?? []);
            }
        })
    };
});

import {
    readOwnEndedSubscriptions,
    selectEndedSubscriptions
} from '../../../../src/services/billing/subscription/read-own-ended-subscriptions';

const SEEN = new Date('2026-11-20T12:00:00.000Z');

const row = (subscriptionId: string, vertical: string, day: string) => ({
    subscriptionId,
    vertical,
    endedAt: new Date(`2026-11-${day}T12:00:00.000Z`)
});

describe('selectEndedSubscriptions (P-124)', () => {
    it('keeps the most recent one per vertical and drops verticals with a live subscription', () => {
        const ended = [
            row('last', 'accommodation', '20'),
            row('live-elsewhere', 'venue', '18'),
            row('older', 'accommodation', '02')
        ];

        const shown = selectEndedSubscriptions({ ended, occupiedVerticals: ['venue'] });

        expect(shown.map(({ subscriptionId }) => subscriptionId)).toEqual(['last']);
    });
});

describe('readOwnEndedSubscriptions chargesStopped (P-017)', () => {
    const read = async (
        principal: { paymentMethod?: string; cancelledSeenAt?: Date | null },
        addons: { vertical: string; total: number; confirmed: number }[] = []
    ) => {
        mocks.results = [
            [],
            [
                {
                    ...row('ended', 'accommodation', '20'),
                    planSlug: 'owner-pro',
                    planName: 'Pro',
                    paymentMethod: 'CARD',
                    cancelledSeenAt: SEEN,
                    ...principal
                }
            ],
            addons
        ];
        const [ended] = await readOwnEndedSubscriptions({ userId: 'user' });
        return ended?.chargesStopped;
    };

    beforeEach(() => vi.clearAllMocks());

    it('is true when the provider was read as cancelled, add-ons included', async () => {
        expect(await read({}, [{ vertical: 'accommodation', total: 2, confirmed: 2 }])).toBe(true);
        expect(mocks.select).toHaveBeenCalledTimes(3);
    });

    it('is false when no read saw the authorization cancelled, or it has no provider link', async () => {
        expect(await read({ cancelledSeenAt: null })).toBe(false);
    });

    it('is false while one add-on of the vertical is unconfirmed', async () => {
        expect(await read({}, [{ vertical: 'accommodation', total: 2, confirmed: 1 }])).toBe(false);
    });

    it('ignores the add-ons of another vertical', async () => {
        expect(await read({}, [{ vertical: 'venue', total: 1, confirmed: 0 }])).toBe(true);
    });

    it('is true for a manual payer, whom the provider never charges', async () => {
        expect(await read({ paymentMethod: 'MANUAL', cancelledSeenAt: null })).toBe(true);
    });
});
