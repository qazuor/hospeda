/**
 * The venue-agenda payload schema (HOS-1042).
 *
 * The refinement in this schema is the ONLY thing standing between the two
 * recurrence shapes and a database full of entries no renderer can place, so
 * most of what follows is about it. An entry is either dated or weekly, and:
 *
 *  1. A `once` entry with no `date` is REJECTED — there would be no day to put
 *     it on, and the column is nullable precisely so both shapes can share one
 *     table, which means the database will not catch this.
 *  2. A `weekly` entry with no `weekday` is rejected for the mirror reason.
 *  3. An entry carrying BOTH is rejected. This is the shape a client produces
 *     by toggling the recurrence control without clearing the other field, and
 *     it is the most likely real bug: nothing about it looks wrong.
 *  4. Weekday `0` (Sunday) parses. It is falsy, and every `||` between here and
 *     the database would silently turn it into "no day at all".
 *
 * Plus the two decisions that are easy to "simplify" away later:
 *
 *  5. An EMPTY `events` array parses. It is the venue that stopped doing live
 *     music saying "take the agenda down"; rejecting it leaves them no way to.
 *  6. An `endTime` EARLIER than `startTime` parses. "Cena show, de 22 a 02" is
 *     an ordinary announcement and the one case where that is correct rather
 *     than a typo. Only a zero-length event is refused.
 *
 * @module test/entities/venue/venue.event.schema
 */
import { describe, expect, it } from 'vitest';
import {
    VENUE_EVENTS_MAX_ENTRIES,
    VENUE_EVENTS_MAX_TOTAL_ENTRIES,
    VenueEventInputSchema,
    VenueEventOwnerSchema,
    VenueEventPublicFeaturedSchema,
    VenueEventPublicSchema,
    VenueEventsReplacePayloadSchema,
    VenueEventTicketUrlSchema
} from '../../../src/entities/venue/subtypes/venue.event.schema.js';
import { VenuePublicSchema } from '../../../src/entities/venue/venue.access.schema.js';

/** A valid weekly happy hour, the shape most of these tests vary from. */
const WEEKLY_HAPPY_HOUR = {
    title: 'Happy hour',
    recurrence: 'weekly' as const,
    weekday: 4,
    startTime: '18:00',
    endTime: '20:00'
};

/** A valid one-off, for the dated half of the refinement. */
const ONE_OFF_SHOW = {
    title: 'Cena show',
    recurrence: 'once' as const,
    date: '2026-09-12',
    startTime: '22:00'
};

describe('VenueEventInputSchema — the recurrence refinement (HOS-1042)', () => {
    it('accepts a weekly entry carrying a weekday and no date', () => {
        // Act
        const result = VenueEventInputSchema.safeParse(WEEKLY_HAPPY_HOUR);

        // Assert
        expect(result.success).toBe(true);
    });

    it('accepts a one-off entry carrying a date and no weekday', () => {
        // Act
        const result = VenueEventInputSchema.safeParse(ONE_OFF_SHOW);

        // Assert
        expect(result.success).toBe(true);
    });

    it('rejects a one-off entry with no date, naming the date field', () => {
        // The path matters as much as the refusal: the editor hangs the message
        // on a field, and an issue reported at the object root would surface as
        // a form that is invalid with nothing highlighted.
        // Arrange
        const { date: _omitted, ...withoutDate } = ONE_OFF_SHOW;

        // Act
        const result = VenueEventInputSchema.safeParse(withoutDate);

        // Assert
        expect(result.success).toBe(false);
        expect(result.error?.issues.some((i) => i.path.includes('date'))).toBe(true);
    });

    it('rejects a weekly entry with no weekday, naming the weekday field', () => {
        // Arrange
        const { weekday: _omitted, ...withoutWeekday } = WEEKLY_HAPPY_HOUR;

        // Act
        const result = VenueEventInputSchema.safeParse(withoutWeekday);

        // Assert
        expect(result.success).toBe(false);
        expect(result.error?.issues.some((i) => i.path.includes('weekday'))).toBe(true);
    });

    it('rejects an entry carrying BOTH a date and a weekday', () => {
        // The shape a client produces by flipping the recurrence control
        // without clearing the field it just stopped using. Nothing about the
        // resulting object looks wrong, which is exactly why it needs a test.
        // Arrange
        const both = { ...WEEKLY_HAPPY_HOUR, date: '2026-09-12' };

        // Act
        const result = VenueEventInputSchema.safeParse(both);

        // Assert
        expect(result.success).toBe(false);
    });

    it('accepts weekday 0 — Sunday is falsy and must survive anyway', () => {
        // Arrange
        const sunday = { ...WEEKLY_HAPPY_HOUR, weekday: 0 };

        // Act
        const result = VenueEventInputSchema.safeParse(sunday);

        // Assert
        expect(result.success).toBe(true);
        expect(result.data?.weekday).toBe(0);
    });

    it('rejects a weekday outside 0-6', () => {
        // Act
        const result = VenueEventInputSchema.safeParse({
            ...WEEKLY_HAPPY_HOUR,
            weekday: 7
        });

        // Assert
        expect(result.success).toBe(false);
    });
});

describe('VenueEventInputSchema — times (HOS-1042)', () => {
    it('accepts an end time EARLIER than the start — a show that crosses midnight', () => {
        // Act
        const result = VenueEventInputSchema.safeParse({
            ...ONE_OFF_SHOW,
            startTime: '22:00',
            endTime: '02:00'
        });

        // Assert
        expect(result.success).toBe(true);
    });

    it('rejects an end time EQUAL to the start — a zero-length event', () => {
        // Act
        const result = VenueEventInputSchema.safeParse({
            ...ONE_OFF_SHOW,
            startTime: '22:00',
            endTime: '22:00'
        });

        // Assert
        expect(result.success).toBe(false);
    });

    it('accepts an omitted end time — "desde las 21" is a real announcement', () => {
        // Act
        const result = VenueEventInputSchema.safeParse(ONE_OFF_SHOW);

        // Assert
        expect(result.success).toBe(true);
        expect(result.data?.endTime).toBeUndefined();
    });

    it('rejects a time carrying seconds, so two spellings of one instant cannot coexist', () => {
        // Act
        const result = VenueEventInputSchema.safeParse({
            ...WEEKLY_HAPPY_HOUR,
            startTime: '18:00:00'
        });

        // Assert
        expect(result.success).toBe(false);
    });

    it('rejects a 24-hour clock past 23:59', () => {
        // Act
        const result = VenueEventInputSchema.safeParse({
            ...WEEKLY_HAPPY_HOUR,
            startTime: '24:00'
        });

        // Assert
        expect(result.success).toBe(false);
    });
});

describe('VenueEventsReplacePayloadSchema (HOS-1042)', () => {
    it('accepts an EMPTY agenda — that is how a venue takes it down', () => {
        // Act
        const result = VenueEventsReplacePayloadSchema.safeParse({ events: [] });

        // Assert
        expect(result.success).toBe(true);
        expect(result.data?.events).toEqual([]);
    });

    it('defaults isActive to true, so a new entry is published without saying so', () => {
        // Act
        const result = VenueEventsReplacePayloadSchema.safeParse({
            events: [WEEKLY_HAPPY_HOUR]
        });

        // Assert
        expect(result.success).toBe(true);
        expect(result.data?.events[0]?.isActive).toBe(true);
    });

    it('allows more than the non-past ceiling, since past entries are counted by the service (HOS-2254)', () => {
        const many = Array.from({ length: VENUE_EVENTS_MAX_ENTRIES + 5 }, () => ({
            ...WEEKLY_HAPPY_HOUR
        }));

        const result = VenueEventsReplacePayloadSchema.safeParse({ events: many });

        expect(result.success).toBe(true);
    });

    it('refuses a document over the hard total cap', () => {
        const tooMany = Array.from({ length: VENUE_EVENTS_MAX_TOTAL_ENTRIES + 1 }, () => ({
            ...WEEKLY_HAPPY_HOUR
        }));

        expect(VenueEventsReplacePayloadSchema.safeParse({ events: tooMany }).success).toBe(false);
    });

    it('rejects the whole document when ONE entry has a broken recurrence', () => {
        // The refinement runs per entry, and a payload that half-parsed would
        // be worse than one that failed: the owner would save four events and
        // silently lose the fifth.
        // Arrange
        const { weekday: _omitted, ...broken } = WEEKLY_HAPPY_HOUR;

        // Act
        const result = VenueEventsReplacePayloadSchema.safeParse({
            events: [WEEKLY_HAPPY_HOUR, broken]
        });

        // Assert
        expect(result.success).toBe(false);
    });
});

describe('VenueEventInputSchema: optional id (HOS-2291)', () => {
    const base = {
        title: 'Jueves de jazz',
        recurrence: 'weekly' as const,
        weekday: 4,
        startTime: '21:00'
    };

    it('keeps a valid id through parsing', () => {
        const id = '33333333-3333-4333-8333-333333333333';
        const parsed = VenueEventInputSchema.safeParse({ ...base, id });
        expect(parsed.success && parsed.data.id).toBe(id);
    });

    it('accepts an entry without id (a new event)', () => {
        const parsed = VenueEventInputSchema.safeParse(base);
        expect(parsed.success && parsed.data.id).toBeUndefined();
    });

    it('rejects an id that is not a uuid', () => {
        expect(VenueEventInputSchema.safeParse({ ...base, id: 'nope' }).success).toBe(false);
    });
});

describe('VenueEventInputSchema: ticketUrl (HOS-2255)', () => {
    const base = {
        title: 'Jueves de jazz',
        recurrence: 'weekly' as const,
        weekday: 4,
        startTime: '21:00'
    };
    const parse = (ticketUrl: unknown) => VenueEventInputSchema.safeParse({ ...base, ticketUrl });

    it.each([
        'https://www.passline.com/e/x',
        'https://venti.com.ar/evento?id=1#top'
    ])('accepts %s', (url) => {
        expect(parse(url).success).toBe(true);
    });

    it.each([
        'http://example.com/e',
        'javascript:alert(1)',
        'https://user:pass@example.com/e',
        'https://user@example.com/e',
        'ftp://example.com',
        'not a url'
    ])('rejects %s', (url) => {
        expect(parse(url).success).toBe(false);
    });

    it('rejects a link over 2048 characters', () => {
        expect(parse(`https://example.com/${'a'.repeat(2048)}`).success).toBe(false);
    });

    it('reports the https message for http', () => {
        const result = VenueEventTicketUrlSchema.safeParse('http://example.com');
        expect(result.success).toBe(false);
        expect(JSON.stringify(result.error?.issues)).toContain(
            'zodError.venue.event.ticketUrl.httpsRequired'
        );
    });

    it('treats absent, null and empty as no link', () => {
        for (const value of [undefined, null, '', '   ']) {
            const parsed = parse(value);
            expect(parsed.success).toBe(true);
            expect(parsed.success && (parsed.data.ticketUrl ?? null)).toBeNull();
        }
    });

    it('trims the link', () => {
        const parsed = parse('  https://example.com/e  ');
        expect(parsed.success && parsed.data.ticketUrl).toBe('https://example.com/e');
    });
});

describe('VenueEventPublicFeaturedSchema (HOS-2279)', () => {
    const storedRow = {
        id: '11111111-1111-4111-8111-111111111111',
        venueId: '22222222-2222-4222-8222-222222222222',
        title: 'Happy hour',
        description: null,
        recurrence: 'weekly' as const,
        date: null,
        weekday: 4,
        startTime: '18:00',
        endTime: '20:00',
        ticketUrl: null,
        suspendedForDate: null,
        isActive: true,
        displayOrder: 0,
        createdAt: new Date('2026-01-01T00:00:00Z'),
        updatedAt: new Date('2026-01-01T00:00:00Z')
    };

    it('requires the computed isFeatured on the public detail payload', () => {
        expect(VenueEventPublicFeaturedSchema.safeParse(storedRow).success).toBe(false);
        expect(
            VenueEventPublicFeaturedSchema.safeParse({ ...storedRow, isFeatured: true }).success
        ).toBe(true);
        expect(
            VenueEventPublicFeaturedSchema.safeParse({ ...storedRow, isFeatured: 'yes' }).success
        ).toBe(false);
    });

    it('does not make isFeatured required on the stored/owner shapes', () => {
        expect(VenueEventPublicSchema.safeParse(storedRow).success).toBe(true);
        expect(VenueEventOwnerSchema.safeParse({ ...storedRow, isPast: false }).success).toBe(true);
    });

    it('accepts an optional boolean isBoosted on the owner shape (HOS-2288)', () => {
        const owner = { ...storedRow, isPast: false };

        expect(VenueEventOwnerSchema.safeParse(owner).success).toBe(true);
        expect(VenueEventOwnerSchema.safeParse({ ...owner, isBoosted: true }).success).toBe(true);
        expect(VenueEventOwnerSchema.safeParse({ ...owner, isBoosted: 'yes' }).success).toBe(false);
    });

    it('does not require isFeatured on an owner write payload', () => {
        const parsed = VenueEventsReplacePayloadSchema.safeParse({
            events: [WEEKLY_HAPPY_HOUR]
        });

        expect(parsed.success).toBe(true);
    });

    it('is the element type of venueEvents on the access schema', () => {
        const field = VenuePublicSchema.shape.venueEvents;

        expect(field.safeParse([storedRow]).success).toBe(false);
        expect(field.safeParse([{ ...storedRow, isFeatured: false }]).success).toBe(true);
    });
});
