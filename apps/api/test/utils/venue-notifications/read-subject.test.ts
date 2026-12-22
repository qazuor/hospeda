/**
 * Unit tests for `readVenueNotificationSubject` (HOS-3196): the event title the unsubscribe pages
 * show must never come from a soft-deleted event. The DB is stubbed, so the where-clause is
 * captured through tagging stand-ins for the drizzle operators.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const rows = vi.fn();
const whereSpy = vi.fn();

vi.mock('drizzle-orm', () => ({
    and: (...parts: unknown[]) => ({ op: 'and', parts }),
    eq: (left: unknown, right: unknown) => ({ op: 'eq', left, right }),
    isNull: (column: unknown) => ({ op: 'isNull', column })
}));

vi.mock('@repo/db', () => ({
    venueEventSubscriptions: { id: 'sub.id', venueEventId: 'sub.venue_event_id' },
    venueEvents: { id: 'event.id', title: 'event.title', deletedAt: 'event.deleted_at' },
    venueFollows: { id: 'follow.id' },
    getDb: () => ({
        select: () => ({
            from: () => ({
                innerJoin: () => ({
                    where: (condition: unknown) => {
                        whereSpy(condition);
                        return { limit: () => rows() };
                    }
                })
            })
        })
    })
}));

import { readVenueNotificationSubject } from '../../../src/utils/venue-notifications/unsubscribe';

const ID = '3f1c7a52-9d0e-4b6a-8c11-5a2e7b9d4f01';

beforeEach(() => {
    rows.mockReset();
    whereSpy.mockReset();
});

describe('readVenueNotificationSubject', () => {
    it('returns the title of a live event', async () => {
        rows.mockResolvedValue([{ title: 'Noche de jazz' }]);

        await expect(
            readVenueNotificationSubject({ id: ID, kind: 'venue_event' })
        ).resolves.toEqual({
            kind: 'venue_event',
            eventTitle: 'Noche de jazz'
        });
    });

    it('excludes soft-deleted events in the query, and answers no title when none matches', async () => {
        rows.mockResolvedValue([]);

        const subject = await readVenueNotificationSubject({ id: ID, kind: 'venue_event' });

        expect(subject).toEqual({ kind: 'venue_event', eventTitle: null });
        const condition = whereSpy.mock.calls[0]?.[0] as { parts: unknown[] };
        expect(condition.parts).toContainEqual({ op: 'isNull', column: 'event.deleted_at' });
    });

    it('reads nothing for a follow token', async () => {
        await expect(
            readVenueNotificationSubject({ id: ID, kind: 'venue_follow' })
        ).resolves.toEqual({
            kind: 'venue_follow',
            eventTitle: null
        });
        expect(rows).not.toHaveBeenCalled();
    });
});
