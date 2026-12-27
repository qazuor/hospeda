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
    const read = async (unstoppedVerticals: readonly string[]) => {
        mocks.results = [
            [],
            [
                {
                    ...row('ended', 'accommodation', '20'),
                    planSlug: 'owner-pro',
                    planName: 'Pro'
                }
            ],
            unstoppedVerticals.map((vertical) => ({ vertical }))
        ];
        const [ended] = await readOwnEndedSubscriptions({ userId: 'user' });
        return ended?.chargesStopped;
    };

    beforeEach(() => vi.clearAllMocks());

    it.each([
        ['nothing is unconfirmed', [], true],
        ['its vertical has an unconfirmed charge', ['accommodation'], false],
        ['only another vertical has one', ['venue'], true]
    ])('when %s', async (_label, verticals, expected) => {
        expect(await read(verticals)).toBe(expected);
        expect(mocks.select).toHaveBeenCalledTimes(3);
    });
});
