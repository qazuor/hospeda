/**
 * The venue-agenda read projection (HOS-1042).
 *
 * ## Why this exists at all
 *
 * A Postgres `time` column does NOT return what was written to it. Measured
 * against this repo's own database on 2026-09-03:
 *
 * ```
 * CREATE TEMP TABLE t_probe(a time, b time);
 * INSERT INTO t_probe VALUES ('18:00','02:30');
 * SELECT a::text, b::text FROM t_probe;   ->  18:00:00 | 02:30:00
 * ```
 *
 * `venueEventTimeSchema` rejects seconds on purpose — two spellings of one
 * instant is a field whose equality checks are wrong somewhere downstream — so
 * without the projection every read would fail its OWN response schema, and the
 * owner's editor would be handed a value it could not re-submit. The bug is
 * invisible in any test that never touches Postgres, which is precisely why the
 * measurement above is quoted rather than trusted to memory.
 *
 * @module test/services/venue/venue.events
 */
import { VenueEventOwnerSchema, VenueEventPublicSchema } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { projectEvent, toClockTime } from '../../../src/services/venue/venue.events.js';

describe('toClockTime (HOS-1042)', () => {
    it('truncates the seconds a Postgres time column appends', () => {
        expect(toClockTime('18:00:00')).toBe('18:00');
    });

    it('leaves a value already in HH:MM untouched, so it is safe to apply twice', () => {
        expect(toClockTime('18:00')).toBe('18:00');
        expect(toClockTime(toClockTime('18:00:00'))).toBe('18:00');
    });

    it('passes null through — an unstated end time is not a time', () => {
        expect(toClockTime(null)).toBeNull();
    });

    it('does not shift a time past midnight', () => {
        // The 02:30 half of the probe above. A naive "parse and reformat"
        // implementation is where a timezone would get involved and move this.
        expect(toClockTime('02:30:00')).toBe('02:30');
    });
});

/** The notice-bookkeeping columns that must never reach a response (HOS-2268/2269). */
const INTERNAL_NOTICE_COLUMNS = {
    newNoticeAt: new Date('2026-12-01T00:00:00Z'),
    newNoticeRecipients: 7,
    notifiedSnapshot: { startTime: '22:00' },
    changeTouchedAt: new Date('2026-12-02T00:00:00Z'),
    lastChangeNoticeAt: new Date('2026-12-03T00:00:00Z')
} as const;
const INTERNAL_KEYS = Object.keys(INTERNAL_NOTICE_COLUMNS);

describe('projectEvent (HOS-1042)', () => {
    /** A stored row exactly as Postgres hands it back. */
    const storedRow = {
        id: '33333333-3333-4333-8333-333333333333',
        venueId: '22222222-2222-4222-8222-222222222222',
        title: 'Cena show',
        description: null,
        recurrence: 'once' as const,
        date: '2026-09-12',
        weekday: null,
        startTime: '22:00:00',
        endTime: '02:00:00',
        ticketUrl: null,
        suspendedForDate: null,
        isActive: true,
        displayOrder: 0,
        createdAt: new Date('2026-09-01T00:00:00Z'),
        updatedAt: new Date('2026-09-01T00:00:00Z')
    };

    it('turns a raw stored row into one the public schema accepts', () => {
        // The assertion that would have caught the bug: the RAW row fails and
        // the projected one passes. Asserting only the projected half would
        // stay green if the schema were loosened instead of the read fixed.
        expect(VenueEventPublicSchema.safeParse(storedRow).success).toBe(false);
        expect(VenueEventPublicSchema.safeParse(projectEvent(storedRow)).success).toBe(true);
    });

    it('leaves the calendar date exactly as stored', () => {
        // A `date` column round-trips its YYYY-MM-DD verbatim (measured), which
        // is the whole reason the column is a `date` and not a `timestamp`. If
        // this ever fails, something started parsing it as an instant.
        expect(projectEvent(storedRow).date).toBe('2026-09-12');
    });

    it('carries the ticket link through as stored (HOS-2255)', () => {
        const link = 'https://www.passline.com/e/jazz';
        expect(projectEvent({ ...storedRow, ticketUrl: link }).ticketUrl).toBe(link);
        expect(projectEvent(storedRow).ticketUrl).toBeNull();
    });

    it('keeps a null end time null rather than inventing one', () => {
        expect(projectEvent({ ...storedRow, endTime: null }).endTime).toBeNull();
    });

    it('exposes exactly the public fields and never an internal column', () => {
        // A column added to the table later must not reach a response until it
        // is added to the projection on purpose (HOS-2291).
        const withInternals = {
            ...storedRow,
            createdById: '44444444-4444-4444-8444-444444444444',
            updatedById: '44444444-4444-4444-8444-444444444444',
            internalFlag: 'secret',
            ...INTERNAL_NOTICE_COLUMNS
        };

        expect(Object.keys(projectEvent(withInternals)).sort()).toStrictEqual(
            [
                'id',
                'venueId',
                'title',
                'description',
                'recurrence',
                'date',
                'weekday',
                'startTime',
                'endTime',
                'ticketUrl',
                'suspendedForDate',
                'isActive',
                'displayOrder',
                'createdAt',
                'updatedAt'
            ].sort()
        );
    });
});

describe('internal notice columns never leave the server (HOS-2268 / HOS-2269)', () => {
    const stored = {
        id: '33333333-3333-4333-8333-333333333333',
        venueId: '22222222-2222-4222-8222-222222222222',
        title: 'Happy hour',
        description: null,
        recurrence: 'weekly' as const,
        date: null,
        weekday: 4,
        startTime: '18:00:00',
        endTime: null,
        ticketUrl: null,
        suspendedForDate: '2026-12-24',
        isActive: true,
        displayOrder: 0,
        createdAt: new Date('2026-09-01T00:00:00Z'),
        updatedAt: new Date('2026-09-01T00:00:00Z'),
        ...INTERNAL_NOTICE_COLUMNS
    };

    it('the public projection carries none of the five internal keys', () => {
        const projected = projectEvent(stored);

        for (const key of INTERNAL_KEYS) {
            expect(projected).not.toHaveProperty(key);
        }
        expect(projected.suspendedForDate).toBe('2026-12-24');
    });

    it('the owner projection (projection + isPast) carries none of the five internal keys', () => {
        const owner = VenueEventOwnerSchema.parse({ ...projectEvent(stored), isPast: false });

        for (const key of INTERNAL_KEYS) {
            expect(owner).not.toHaveProperty(key);
        }
        expect(owner.suspendedForDate).toBe('2026-12-24');
    });

    it('the public schema strips the internal keys even from a raw stored row', () => {
        const parsed = VenueEventPublicSchema.parse({ ...stored, startTime: '18:00' });

        for (const key of INTERNAL_KEYS) {
            expect(parsed).not.toHaveProperty(key);
        }
    });
});
