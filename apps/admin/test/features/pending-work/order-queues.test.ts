import { describe, expect, it } from 'vitest';
import { formatQueueAge, type KnownQueue, orderQueues } from '@/features/pending-work/order-queues';
import { QUEUE_CATALOG } from '@/features/pending-work/queue-catalog';

describe('orderQueues', () => {
    it('groups urgent work first and sends a zero-count urgent queue to the end', () => {
        const catalog = { ...QUEUE_CATALOG, eventModeration: { urgency: 'money' } as const };
        const rest: KnownQueue = {
            key: 'destinationModeration',
            status: 'unavailable',
            count: null,
            oldestAt: null
        };
        const urgent: KnownQueue = {
            key: 'eventModeration',
            status: 'ok',
            count: 3,
            oldestAt: null
        };
        const clear: KnownQueue = { ...urgent, count: 0 };
        expect(orderQueues({ queues: [rest, urgent], catalog })).toEqual({
            money: [urgent],
            rest: [rest],
            clear: []
        });
        expect(orderQueues({ queues: [rest, clear], catalog })).toEqual({
            money: [],
            rest: [rest],
            clear: [clear]
        });
    });

    it('sorts unavailable first, then dates ascending, then missing dates', () => {
        const undated: KnownQueue = {
            key: 'destinationModeration',
            status: 'ok',
            count: 1,
            oldestAt: null
        };
        const dated: KnownQueue = {
            key: 'postModeration',
            status: 'ok',
            count: 1,
            oldestAt: '2026-01-02T04:00:00Z'
        };
        const older: KnownQueue = { ...dated, oldestAt: '2026-01-02T00:30:00-03:00' };
        const unavailable: KnownQueue = {
            key: 'eventModeration',
            status: 'unavailable',
            count: null,
            oldestAt: null
        };
        expect(
            orderQueues({ queues: [undated, dated, older, unavailable], catalog: QUEUE_CATALOG })
                .rest
        ).toEqual([unavailable, older, dated, undated]);
    });

    it('breaks equal instants in different offsets by catalog order, not input order', () => {
        const destination: KnownQueue = {
            key: 'destinationModeration',
            status: 'ok',
            count: 1,
            oldestAt: '2026-01-01T23:30:00-03:00'
        };
        const post: KnownQueue = {
            key: 'postModeration',
            status: 'ok',
            count: 1,
            oldestAt: '2026-01-02T02:30:00Z'
        };
        const queues = Object.freeze([post, destination]);
        expect(orderQueues({ queues, catalog: QUEUE_CATALOG }).rest).toEqual([destination, post]);
    });
});

describe('formatQueueAge', () => {
    it('uses elapsed minutes across Argentine midnight and shows the Argentine timestamp', () => {
        expect(
            formatQueueAge({
                oldestAt: '2026-01-02T02:45:00Z',
                generatedAt: '2026-01-02T03:15:00Z'
            })
        ).toEqual({
            label: 'hace 30 minutos',
            title: expect.stringMatching(/1\/1\/26.*23:45:00/)
        });
    });
});
