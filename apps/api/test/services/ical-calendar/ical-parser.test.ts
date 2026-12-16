/**
 * iCal Feed Parser/Adapter Tests (HOS-162 Phase 3 — Layer B).
 *
 * Unit tests for `parseIcsToRows` (pure, in-memory `.ics` text → occupancy
 * rows) and `fetchAndParseIcsFeed` (the thin SSRF-guarded fetch + parse
 * wrapper). Uses inline Airbnb/Booking-style all-day `VEVENT` fixtures — no
 * network I/O for `parseIcsToRows`; `safeExternalFetch` is mocked for
 * `fetchAndParseIcsFeed`.
 *
 * Scenarios covered (AAA pattern):
 * 1. Single all-day reservation — `DTEND` is EXCLUSIVE, checkout day free.
 * 2. Multi-day reservation enumerated across every occupied day.
 * 3. Two overlapping VEVENTs collapse to one row per date (first wins).
 * 4. A `STATUS:CANCELLED` VEVENT is excluded from the desired set.
 * 5. A WELL-FORMED VCALENDAR with zero VEVENTs → SUCCESS with `rows: []`
 *    (HOS-162 judgment-day Fix A1 — a new host with no bookings yet must not
 *    be treated as an error).
 * 6. A feed `node-ical` cannot parse at all, or genuinely non-calendar
 *    garbage text → typed `parse_error` (not thrown).
 * 7. A VEVENT carrying an `RRULE` is skipped, not partially enumerated
 *    (HOS-162 judgment-day Fix B1).
 * 8. Midnight-edge / timezone case — an all-day date is recovered correctly
 *    regardless of the process's `TZ` (the `node-ical` local-midnight quirk).
 * 9. `date >= fromDate` filtering drops past-dated occupied days.
 * 10. `fetchAndParseIcsFeed` delegates to `parseIcsToRows` on a successful
 *    `safeExternalFetch`, and maps a blocked/failed fetch to `fetch_error`.
 *
 * @module test/services/ical-calendar/ical-parser
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@repo/utils/safe-fetch', () => ({
    safeExternalFetch: vi.fn()
}));

vi.mock('../../../src/utils/logger.js', () => ({
    apiLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));

// Import after vi.mock so we get the mocked version.
import { safeExternalFetch } from '@repo/utils/safe-fetch';
import {
    fetchAndParseIcsFeed,
    parseIcsToRows
} from '../../../src/services/ical-calendar/ical-parser.js';
import { apiLogger } from '../../../src/utils/logger.js';

const mockFetch = vi.mocked(safeExternalFetch);
const mockLoggerWarn = vi.mocked(apiLogger.warn);

/** Wraps a set of `VEVENT` blocks in a minimal but realistic VCALENDAR envelope. */
const buildIcs = (events: string): string =>
    [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Airbnb Inc//Hosting Calendar 0.8.8//EN',
        'CALSCALE:GREGORIAN',
        'X-WR-CALNAME:Airbnb',
        events.trim(),
        'END:VCALENDAR'
    ].join('\n');

/** Builds a single all-day `VEVENT` block, `DTEND` exclusive per RFC 5545. */
const allDayEvent = (input: {
    uid: string;
    dtstart: string;
    dtend: string;
    status?: string;
    summary?: string;
}): string =>
    [
        'BEGIN:VEVENT',
        `DTSTART;VALUE=DATE:${input.dtstart}`,
        `DTEND;VALUE=DATE:${input.dtend}`,
        'DTSTAMP:20260701T120000Z',
        `UID:${input.uid}`,
        `SUMMARY:${input.summary ?? 'Reserved'}`,
        ...(input.status === undefined ? [] : [`STATUS:${input.status}`]),
        'END:VEVENT'
    ].join('\n');

describe('ical-parser', () => {
    describe('parseIcsToRows', () => {
        it('should leave the checkout day free for a single all-day reservation', async () => {
            // Arrange — Jul-10 to Jul-12 (DTEND exclusive) blocks Jul-10 and Jul-11 only.
            const icsText = buildIcs(
                allDayEvent({ uid: 'evt-1@airbnb.com', dtstart: '20260710', dtend: '20260712' })
            );

            // Act
            const result = await parseIcsToRows({ icsText, fromDate: '2026-01-01' });

            // Assert
            expect(result).toEqual({
                ok: true,
                rows: [
                    { date: '2026-07-10', externalEventId: 'evt-1@airbnb.com', title: 'Reserved' },
                    { date: '2026-07-11', externalEventId: 'evt-1@airbnb.com', title: 'Reserved' }
                ]
            });
        });

        it('should enumerate every occupied day of a multi-day reservation', async () => {
            // Arrange — a 5-night stay, Jul-10 to Jul-15.
            const icsText = buildIcs(
                allDayEvent({
                    uid: 'evt-multi@booking.com',
                    dtstart: '20260710',
                    dtend: '20260715'
                })
            );

            // Act
            const result = await parseIcsToRows({ icsText, fromDate: '2026-01-01' });

            // Assert
            expect(result.ok).toBe(true);
            const rows = result.ok ? result.rows : [];
            expect(rows.map((r) => r.date)).toEqual([
                '2026-07-10',
                '2026-07-11',
                '2026-07-12',
                '2026-07-13',
                '2026-07-14'
            ]);
            expect(rows.every((r) => r.externalEventId === 'evt-multi@booking.com')).toBe(true);
        });

        it('carries the VEVENT SUMMARY as the row title, and null when SUMMARY is absent (HOS-175)', async () => {
            // Arrange — one titled event, one with no SUMMARY line at all.
            const icsText = [
                'BEGIN:VCALENDAR',
                'VERSION:2.0',
                'PRODID:-//Test//EN',
                'BEGIN:VEVENT',
                'DTSTART;VALUE=DATE:20260710',
                'DTEND;VALUE=DATE:20260711',
                'DTSTAMP:20260701T120000Z',
                'UID:evt-titled@other.com',
                'SUMMARY:Familia García',
                'END:VEVENT',
                'BEGIN:VEVENT',
                'DTSTART;VALUE=DATE:20260712',
                'DTEND;VALUE=DATE:20260713',
                'DTSTAMP:20260701T120000Z',
                'UID:evt-untitled@other.com',
                'END:VEVENT',
                'END:VCALENDAR'
            ].join('\n');

            // Act
            const result = await parseIcsToRows({ icsText, fromDate: '2026-01-01' });

            // Assert — titled event carries its SUMMARY; the summary-less one is null.
            expect(result).toEqual({
                ok: true,
                rows: [
                    {
                        date: '2026-07-10',
                        externalEventId: 'evt-titled@other.com',
                        title: 'Familia García'
                    },
                    {
                        date: '2026-07-12',
                        externalEventId: 'evt-untitled@other.com',
                        title: null
                    }
                ]
            });
        });

        it('truncates a SUMMARY longer than 500 chars to exactly 500 chars (HOS-175 poison-pill guard)', async () => {
            // Arrange — a 600-char SUMMARY (well past the DB's varchar(500)
            // cap). An untruncated title would make the DB insert throw
            // "value too long for type character varying(500)", rolling back
            // the entire atomic sync and turning the feed into a poison pill.
            const oversizedSummary = 'A'.repeat(600);
            const icsText = [
                'BEGIN:VCALENDAR',
                'VERSION:2.0',
                'PRODID:-//Test//EN',
                'BEGIN:VEVENT',
                'DTSTART;VALUE=DATE:20260710',
                'DTEND;VALUE=DATE:20260711',
                'DTSTAMP:20260701T120000Z',
                'UID:evt-oversized@other.com',
                `SUMMARY:${oversizedSummary}`,
                'END:VEVENT',
                'END:VCALENDAR'
            ].join('\n');

            // Act
            const result = await parseIcsToRows({ icsText, fromDate: '2026-01-01' });

            // Assert — the persisted title is truncated to exactly 500 chars.
            expect(result.ok).toBe(true);
            const rows = result.ok ? result.rows : [];
            expect(rows).toHaveLength(1);
            expect(rows[0]?.title).toHaveLength(500);
            expect(rows[0]?.title).toBe('A'.repeat(500));
        });

        it('treats a whitespace-only SUMMARY as absent (title: null), not an empty string', async () => {
            // Arrange
            const icsText = [
                'BEGIN:VCALENDAR',
                'VERSION:2.0',
                'PRODID:-//Test//EN',
                'BEGIN:VEVENT',
                'DTSTART;VALUE=DATE:20260710',
                'DTEND;VALUE=DATE:20260711',
                'DTSTAMP:20260701T120000Z',
                'UID:evt-blank@other.com',
                'SUMMARY:   ',
                'END:VEVENT',
                'END:VCALENDAR'
            ].join('\n');

            // Act
            const result = await parseIcsToRows({ icsText, fromDate: '2026-01-01' });

            // Assert
            expect(result.ok).toBe(true);
            const rows = result.ok ? result.rows : [];
            expect(rows).toHaveLength(1);
            expect(rows[0]?.title).toBeNull();
        });

        it('should collapse two overlapping VEVENTs to one row per date, first event winning the shared date', async () => {
            // Arrange — evt-A covers Jul-10..Jul-12, evt-B covers Jul-11..Jul-13
            // (shared date: Jul-11).
            const icsText = buildIcs(
                [
                    allDayEvent({
                        uid: 'evt-A@airbnb.com',
                        dtstart: '20260710',
                        dtend: '20260712'
                    }),
                    allDayEvent({ uid: 'evt-B@airbnb.com', dtstart: '20260711', dtend: '20260713' })
                ].join('\n')
            );

            // Act
            const result = await parseIcsToRows({ icsText, fromDate: '2026-01-01' });

            // Assert — exactly one row per date; the shared date wins evt-A (first in feed order).
            expect(result).toEqual({
                ok: true,
                rows: [
                    { date: '2026-07-10', externalEventId: 'evt-A@airbnb.com', title: 'Reserved' },
                    { date: '2026-07-11', externalEventId: 'evt-A@airbnb.com', title: 'Reserved' },
                    { date: '2026-07-12', externalEventId: 'evt-B@airbnb.com', title: 'Reserved' }
                ]
            });
            const rows = result.ok ? result.rows : [];
            const dates = rows.map((r) => r.date);
            expect(new Set(dates).size).toBe(dates.length);
        });

        it('should exclude a CANCELLED VEVENT from the desired set', async () => {
            // Arrange — one live reservation, one cancelled reservation.
            const icsText = buildIcs(
                [
                    allDayEvent({
                        uid: 'evt-gone@airbnb.com',
                        dtstart: '20260720',
                        dtend: '20260722',
                        status: 'CANCELLED'
                    }),
                    allDayEvent({
                        uid: 'evt-live@airbnb.com',
                        dtstart: '20260710',
                        dtend: '20260711'
                    })
                ].join('\n')
            );

            // Act
            const result = await parseIcsToRows({ icsText, fromDate: '2026-01-01' });

            // Assert
            expect(result).toEqual({
                ok: true,
                rows: [
                    {
                        date: '2026-07-10',
                        externalEventId: 'evt-live@airbnb.com',
                        title: 'Reserved'
                    }
                ]
            });
        });

        it('should treat a well-formed VCALENDAR with zero VEVENTs as SUCCESS with empty rows (Fix A1)', async () => {
            // Arrange — a syntactically-valid VCALENDAR with no reservations,
            // e.g. a brand-new host feed with no bookings yet.
            const icsText = buildIcs('');

            // Act
            const result = await parseIcsToRows({ icsText, fromDate: '2026-01-01' });

            // Assert — NOT an error. A 0-booking feed is a legitimate success.
            expect(result).toEqual({ ok: true, rows: [] });
        });

        it('should return a typed parse_error for garbage, non-calendar text (not throw)', async () => {
            // Arrange
            const icsText = 'this is not an iCal feed at all, just garbage text';

            // Act
            const result = await parseIcsToRows({ icsText, fromDate: '2026-01-01' });

            // Assert
            expect(result.ok).toBe(false);
            expect(result.ok === false && result.kind).toBe('parse_error');
        });

        it('should skip a VEVENT carrying an RRULE instead of half-applying it (Fix B1)', async () => {
            // Arrange — a recurring VEVENT (node-ical does not expand RRULE
            // occurrences) alongside a normal, live single-occurrence VEVENT.
            const icsText = buildIcs(
                [
                    [
                        'BEGIN:VEVENT',
                        'DTSTART;VALUE=DATE:20260710',
                        'DTEND;VALUE=DATE:20260712',
                        'DTSTAMP:20260701T120000Z',
                        'UID:evt-recurring@other.com',
                        'SUMMARY:Recurring block',
                        'RRULE:FREQ=WEEKLY;COUNT=3',
                        'END:VEVENT'
                    ].join('\n'),
                    allDayEvent({
                        uid: 'evt-normal@other.com',
                        dtstart: '20260801',
                        dtend: '20260802'
                    })
                ].join('\n')
            );

            // Act
            const result = await parseIcsToRows({ icsText, fromDate: '2026-01-01' });

            // Assert — the recurring VEVENT contributes NO rows at all (not even
            // its first occurrence); the normal VEVENT is unaffected.
            expect(result).toEqual({
                ok: true,
                rows: [
                    {
                        date: '2026-08-01',
                        externalEventId: 'evt-normal@other.com',
                        title: 'Reserved'
                    }
                ]
            });
            expect(mockLoggerWarn).toHaveBeenCalledWith(
                expect.objectContaining({ uid: 'evt-recurring@other.com' }),
                expect.stringContaining('RRULE')
            );
        });

        it('should return a typed parse_error when node-ical cannot parse the input at all (not throw)', async () => {
            // Arrange — a non-string value node-ical's own parser throws on internally.
            // @ts-expect-error Testing runtime robustness against a value the type
            // signature already forbids (defense against a caller bypassing TS).
            const icsText: string = null;

            // Act
            const result = await parseIcsToRows({ icsText, fromDate: '2026-01-01' });

            // Assert
            expect(result).toEqual({
                ok: false,
                kind: 'parse_error',
                message: expect.any(String)
            });
        });

        it('should recover the exact calendar day for an all-day marker regardless of process TZ (midnight edge)', async () => {
            // Arrange — node-ical constructs all-day markers at LOCAL PROCESS
            // midnight; a positive-UTC-offset zone (Asia/Tokyo) is the case where
            // naive UTC-based extraction would silently return the PREVIOUS day.
            const originalTz = process.env.TZ;
            const icsText = buildIcs(
                allDayEvent({ uid: 'evt-edge@airbnb.com', dtstart: '20260710', dtend: '20260711' })
            );

            try {
                // Act — Tokyo is UTC+9; local midnight Jul-10 there is Jul-09T15:00:00Z.
                process.env.TZ = 'Asia/Tokyo';
                const tokyoResult = await parseIcsToRows({ icsText, fromDate: '2026-01-01' });

                // Act — UTC has no offset; local midnight Jul-10 there is Jul-10T00:00:00Z.
                process.env.TZ = 'UTC';
                const utcResult = await parseIcsToRows({ icsText, fromDate: '2026-01-01' });

                // Assert — both process timezones recover the SAME intended calendar day.
                expect(tokyoResult).toEqual({
                    ok: true,
                    rows: [
                        {
                            date: '2026-07-10',
                            externalEventId: 'evt-edge@airbnb.com',
                            title: 'Reserved'
                        }
                    ]
                });
                expect(utcResult).toEqual({
                    ok: true,
                    rows: [
                        {
                            date: '2026-07-10',
                            externalEventId: 'evt-edge@airbnb.com',
                            title: 'Reserved'
                        }
                    ]
                });
            } finally {
                // Restore so this test never leaks its TZ override into siblings.
                if (originalTz === undefined) {
                    delete process.env.TZ;
                } else {
                    process.env.TZ = originalTz;
                }
            }
        });

        it('should filter out rows dated before fromDate', async () => {
            // Arrange — a reservation spanning Jul-10..Jul-13; fromDate cuts off Jul-10 and Jul-11.
            const icsText = buildIcs(
                allDayEvent({
                    uid: 'evt-cutoff@airbnb.com',
                    dtstart: '20260710',
                    dtend: '20260713'
                })
            );

            // Act
            const result = await parseIcsToRows({ icsText, fromDate: '2026-07-12' });

            // Assert
            expect(result).toEqual({
                ok: true,
                rows: [
                    {
                        date: '2026-07-12',
                        externalEventId: 'evt-cutoff@airbnb.com',
                        title: 'Reserved'
                    }
                ]
            });
        });
    });

    describe('parseIcsToRows - past days (HOS-3115)', () => {
        // Synced on 16 Dec 2026: the import floor is 1 Dec, "today" is 16 Dec.
        const fromDate = '2026-12-01';
        const today = '2026-12-16';

        it('imports the 14th and 15th of a stay that began on the 14th', async () => {
            const icsText = buildIcs(
                allDayEvent({ uid: 'gisela@booking', dtstart: '20261214', dtend: '20261218' })
            );
            const result = await parseIcsToRows({ icsText, fromDate, today });
            expect(result.ok && result.rows.map((r) => r.date)).toEqual([
                '2026-12-14',
                '2026-12-15',
                '2026-12-16',
                '2026-12-17'
            ]);
        });

        it('imports an in-progress stay from its real start even when it began last month', async () => {
            const icsText = buildIcs(
                allDayEvent({ uid: 'long@airbnb', dtstart: '20261128', dtend: '20261220' })
            );
            const result = await parseIcsToRows({ icsText, fromDate, today });
            expect(result.ok && result.rows[0]?.date).toBe('2026-11-28');
        });

        it('clips a finished stay at the first of the month and drops one that ended earlier', async () => {
            const icsText = buildIcs(
                [
                    allDayEvent({ uid: 'done@x', dtstart: '20261129', dtend: '20261203' }),
                    allDayEvent({ uid: 'old@x', dtstart: '20261105', dtend: '20261108' })
                ].join('\n')
            );
            const result = await parseIcsToRows({ icsText, fromDate, today });
            expect(result.ok && result.rows.map((r) => r.date)).toEqual([
                '2026-12-01',
                '2026-12-02'
            ]);
        });

        it('keeps the old behaviour (clip at fromDate) when no `today` is given', async () => {
            const icsText = buildIcs(
                allDayEvent({ uid: 'gisela@booking', dtstart: '20261214', dtend: '20261218' })
            );
            const result = await parseIcsToRows({ icsText, fromDate: '2026-12-16' });
            expect(result.ok && result.rows.map((r) => r.date)).toEqual([
                '2026-12-16',
                '2026-12-17'
            ]);
        });
    });

    describe('fetchAndParseIcsFeed', () => {
        beforeEach(() => {
            mockFetch.mockReset();
        });

        afterEach(() => {
            vi.clearAllMocks();
        });

        it('maps a non-2xx response to fetch_error with the status instead of a parse_error (HOS-3114)', async () => {
            // Arrange
            mockFetch.mockResolvedValue({
                ok: true,
                status: 400,
                body: '{"success":false,"error":{"code":"MISSING_REQUIRED_HEADER"}}',
                finalUrl: 'https://staging-api.example.test/feed.ics'
            });

            // Act
            const result = await fetchAndParseIcsFeed({
                feedUrl: 'https://staging-api.example.test/feed.ics',
                fromDate: '2026-07-01'
            });

            // Assert
            expect(result).toEqual({
                ok: false,
                kind: 'fetch_error',
                message: 'The feed responded with HTTP 400'
            });
        });

        it('should fetch through safeExternalFetch and delegate to parseIcsToRows on success', async () => {
            // Arrange
            const icsText = buildIcs(
                allDayEvent({
                    uid: 'evt-fetched@airbnb.com',
                    dtstart: '20260710',
                    dtend: '20260711'
                })
            );
            mockFetch.mockResolvedValue({
                ok: true,
                status: 200,
                body: icsText,
                finalUrl: 'https://www.airbnb.com/calendar/ical/123.ics'
            });

            // Act
            const result = await fetchAndParseIcsFeed({
                feedUrl: 'https://www.airbnb.com/calendar/ical/123.ics',
                fromDate: '2026-01-01'
            });

            // Assert
            expect(mockFetch).toHaveBeenCalledWith(
                expect.objectContaining({ url: 'https://www.airbnb.com/calendar/ical/123.ics' })
            );
            expect(result).toEqual({
                ok: true,
                rows: [
                    {
                        date: '2026-07-10',
                        externalEventId: 'evt-fetched@airbnb.com',
                        title: 'Reserved'
                    }
                ]
            });
        });

        it('should map a blocked/failed fetch to a typed fetch_error (never call node-ical)', async () => {
            // Arrange — safeExternalFetch blocked the URL (e.g. SSRF policy).
            mockFetch.mockResolvedValue({
                ok: false,
                status: 0,
                error: 'Hostname resolves to a blocked private address',
                blocked: true
            });

            // Act
            const result = await fetchAndParseIcsFeed({
                feedUrl: 'https://internal.example/feed.ics',
                fromDate: '2026-01-01'
            });

            // Assert
            expect(result).toEqual({
                ok: false,
                kind: 'fetch_error',
                message: 'Hostname resolves to a blocked private address'
            });
        });

        it('should forward timeoutMs and maxBytes to safeExternalFetch when provided', async () => {
            // Arrange
            mockFetch.mockResolvedValue({
                ok: false,
                status: 0,
                error: 'Request timed out after 5000 ms',
                blocked: true
            });

            // Act
            await fetchAndParseIcsFeed({
                feedUrl: 'https://www.booking.com/ical.ics',
                fromDate: '2026-01-01',
                timeoutMs: 5000,
                maxBytes: 1_000_000
            });

            // Assert
            expect(mockFetch).toHaveBeenCalledWith(
                expect.objectContaining({ timeoutMs: 5000, maxBytes: 1_000_000 })
            );
        });
    });
});
