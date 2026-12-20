import { rehydrateEffectiveSet } from '@repo/verticals';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    getEvents: vi.fn(),
    effectiveSet: vi.fn()
}));
vi.mock('@repo/service-core', async (original) => ({
    ...(await original<typeof import('@repo/service-core')>()),
    VenueService: class {
        model = {};
    },
    getVenueEvents: mocks.getEvents
}));
vi.mock('../../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({ effectiveSet: mocks.effectiveSet })
}));

import { LimitKeyEnum, type VenueEventPublic, VerticalEnum } from '@repo/schemas';
import type { Context } from 'hono';
import { venueActiveEventsLimit } from '../../../src/utils/listing-access/venue-events-limit';

const OWNER = '11111111-1111-4111-8111-111111111111';
const STAFF = '22222222-2222-4222-8222-222222222222';
const VENUE = '33333333-3333-4333-8333-333333333333';
const NOW = '2026-12-19T15:00:00.000Z';

function stored(index: number, overrides: Partial<VenueEventPublic> = {}): VenueEventPublic {
    return {
        id: `aaaaaaaa-aaaa-4aaa-8aaa-${String(index).padStart(12, '0')}`,
        venueId: VENUE,
        title: `Event ${index}`,
        description: null,
        recurrence: 'once',
        date: '2027-01-10',
        weekday: null,
        startTime: '20:00',
        endTime: '21:00',
        ticketUrl: null,
        suspendedForDate: null,
        isActive: true,
        displayOrder: index,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        ...overrides
    };
}

function input(index: number, overrides: Record<string, unknown> = {}) {
    return {
        title: `Event ${index}`,
        recurrence: 'once',
        date: '2027-01-10',
        startTime: '20:00',
        endTime: '21:00',
        isActive: true,
        ...overrides
    };
}

async function request(events: Array<Record<string, unknown>>, subjectId = OWNER) {
    return venueActiveEventsLimit({
        ctx: {} as Context,
        listingId: VENUE,
        subjectId,
        body: { events }
    });
}

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(NOW));
    vi.clearAllMocks();
    mocks.getEvents.mockResolvedValue({ data: { events: [] } });
    mocks.effectiveSet.mockImplementation(async ({ userId, vertical }) =>
        rehydrateEffectiveSet({
            version: 1,
            userId,
            vertical,
            hasLiveNonTrialTitle: false,
            inheritsTouristVip: false,
            entries: [{ key: 'venue_event_recurrence', value: 1, strategy: 'MAX' }]
        })
    );
});

afterEach(() => {
    vi.useRealTimers();
});

describe('venueActiveEventsLimit', () => {
    it('requests zero for no net increase, including a reduction after a downgrade', async () => {
        // Arrange
        mocks.getEvents.mockResolvedValue({
            data: { events: Array.from({ length: 8 }, (_, index) => stored(index)) }
        });

        // Act / Assert
        await expect(
            request(Array.from({ length: 8 }, (_, index) => input(index)))
        ).resolves.toEqual({
            key: LimitKeyEnum.MAX_VENUE_ACTIVE_EVENTS,
            requested: 0
        });
        await expect(
            request(Array.from({ length: 5 }, (_, index) => input(index)))
        ).resolves.toMatchObject({
            requested: 0
        });
        await expect(
            request(Array.from({ length: 9 }, (_, index) => input(index)))
        ).resolves.toMatchObject({
            requested: 9
        });
    });

    it('reads only the stored agenda of the requested venue', async () => {
        // Arrange / Act
        await request([input(1)]);

        // Assert
        expect(mocks.getEvents).toHaveBeenCalledWith(expect.anything(), { venueId: VENUE });
        expect(mocks.getEvents).toHaveBeenCalledTimes(1);
    });

    it('does not count weeklies when the subject lacks recurrence', async () => {
        // Arrange
        mocks.effectiveSet.mockResolvedValue(
            rehydrateEffectiveSet({
                version: 1,
                userId: OWNER,
                vertical: VerticalEnum.VENUE,
                hasLiveNonTrialTitle: false,
                inheritsTouristVip: false,
                entries: []
            })
        );

        // Act / Assert
        await expect(
            request([input(1, { recurrence: 'weekly', date: null, weekday: 2 })])
        ).resolves.toMatchObject({ requested: 0 });
    });

    it('judges a staff action with the owner subject passed by the middleware', async () => {
        // Arrange / Act
        await request([input(1)], OWNER);

        // Assert
        expect(mocks.effectiveSet).toHaveBeenCalledWith({
            userId: OWNER,
            vertical: VerticalEnum.VENUE
        });
        expect(mocks.effectiveSet).not.toHaveBeenCalledWith({
            userId: STAFF,
            vertical: VerticalEnum.VENUE
        });
    });
});
