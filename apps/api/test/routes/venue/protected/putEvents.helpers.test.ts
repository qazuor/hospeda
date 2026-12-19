import { VenueEventsReplacePayloadSchema } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { venueEventsPayloadCarriesNewWeekly } from '../../../../src/routes/venue/protected/putEvents.helpers';

type Stored = Parameters<typeof venueEventsPayloadCarriesNewWeekly>[0]['storedEvents'][number];

const WEEKLY_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ONCE_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const FOREIGN_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

function stored(overrides: Partial<Stored> = {}): Stored {
    return {
        id: WEEKLY_ID,
        recurrence: 'weekly',
        isActive: true,
        ...overrides
    };
}

function weekly(overrides: Record<string, unknown> = {}) {
    return {
        title: 'Weekly',
        recurrence: 'weekly',
        weekday: 2,
        startTime: '20:00',
        isActive: true,
        ...overrides
    };
}

function once(overrides: Record<string, unknown> = {}) {
    return {
        title: 'Once',
        recurrence: 'once',
        date: '2027-01-10',
        startTime: '20:00',
        isActive: true,
        ...overrides
    };
}

function body(events: Array<Record<string, unknown>>, storedEvents: Stored[] = []) {
    return {
        body: VenueEventsReplacePayloadSchema.parse({ events }),
        storedEvents
    };
}

describe('venueEventsPayloadCarriesNewWeekly', () => {
    it('treats a weekly without an id as new', () => {
        expect(venueEventsPayloadCarriesNewWeekly(body([weekly()]))).toBe(true);
    });

    it('treats converting a stored once into weekly as new', () => {
        expect(
            venueEventsPayloadCarriesNewWeekly(
                body([weekly({ id: ONCE_ID })], [stored({ id: ONCE_ID, recurrence: 'once' })])
            )
        ).toBe(true);
    });

    it('allows a kept stored weekly, including content, weekday and time edits', () => {
        expect(
            venueEventsPayloadCarriesNewWeekly(
                body(
                    [weekly({ id: WEEKLY_ID, title: 'Edited', weekday: 5, startTime: '22:00' })],
                    [stored()]
                )
            )
        ).toBe(false);
    });

    it('treats reactivating a stored weekly as new', () => {
        expect(
            venueEventsPayloadCarriesNewWeekly(
                body([weekly({ id: WEEKLY_ID, isActive: true })], [stored({ isActive: false })])
            )
        ).toBe(true);
    });

    it('allows keeping an inactive weekly inactive and removing a weekly', () => {
        expect(
            venueEventsPayloadCarriesNewWeekly(
                body([weekly({ id: WEEKLY_ID, isActive: false })], [stored({ isActive: false })])
            )
        ).toBe(false);
        expect(venueEventsPayloadCarriesNewWeekly(body([once()], [stored()]))).toBe(false);
    });

    it('treats a foreign or unknown id as new', () => {
        expect(
            venueEventsPayloadCarriesNewWeekly(
                body([weekly({ id: FOREIGN_ID })], [stored({ id: WEEKLY_ID })])
            )
        ).toBe(true);
    });

    it('treats every weekly as new for an old client that sends no ids', () => {
        expect(
            venueEventsPayloadCarriesNewWeekly(
                body([weekly({ title: 'One' }), weekly({ title: 'Two' })], [stored()])
            )
        ).toBe(true);
    });

    it('never requires recurrence for an empty agenda', () => {
        expect(venueEventsPayloadCarriesNewWeekly(body([], [stored()]))).toBe(false);
    });
});
