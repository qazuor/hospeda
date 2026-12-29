/**
 * P-026: an event WITHOUT a guest list is not an event with a CLOSED one. The
 * public status answers 404 for the first, so the sign-up island renders nothing.
 */
import { PublicationStatusEnum, ServiceErrorCode } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const queryResults = vi.hoisted(() => [] as unknown[][]);

vi.mock('@repo/db', async (importOriginal) => {
    const next = async () => queryResults.shift() ?? [];
    const chain = {
        from: () => chain,
        innerJoin: () => chain,
        // The row reads end in `.limit(1)`; the head count is awaited on `.where()`.
        where: () => ({
            limit: next,
            // biome-ignore lint/suspicious/noThenProperty: mimics the drizzle thenable
            then: (resolve: (rows: unknown[]) => unknown) => next().then(resolve)
        })
    };
    return {
        ...(await importOriginal<typeof import('@repo/db')>()),
        getDb: () => ({ select: () => chain })
    };
});

const { VenueGuestListService } = await import(
    '../../../src/services/venue-guest-list/venue-guest-list.service'
);

const INPUT = {
    venueId: '11111111-1111-4111-8111-111111111111',
    eventId: '22222222-2222-4222-8222-222222222222',
    date: '2099-03-06'
};

const EVENT_ROW = {
    venue: { deletedAt: null, publicationStatus: PublicationStatusEnum.PUBLISHED },
    event: {
        recurrence: 'once',
        date: '2099-03-06',
        weekday: null,
        startTime: '23:00:00',
        isActive: true
    }
};

describe('publicStatus without a list vs with a closed one', () => {
    beforeEach(() => {
        queryResults.length = 0;
    });

    it('answers NOT_FOUND for an event that has no list', async () => {
        // Arrange: the event exists, the list query finds nothing
        queryResults.push([EVENT_ROW], []);

        // Act
        const result = await new VenueGuestListService({}).publicStatus(INPUT);

        // Assert
        expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        expect(result.data).toBeUndefined();
    });

    it('still answers closed for a list the venue closed', async () => {
        queryResults.push(
            [EVENT_ROW],
            [{ isOpen: false, closesBeforeStartMinutes: 0, capacity: 10, maxCompanions: 3 }],
            [{ people: 0 }]
        );

        const result = await new VenueGuestListService({}).publicStatus(INPUT);

        expect(result.error).toBeUndefined();
        expect(result.data).toMatchObject({ open: false, full: false });
    });
});
