/**
 * RFC 5545 serialization of the owner iCal export feed (HOS-2588).
 */

import { CalendarExportTokenSchema } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    generateCalendarExportToken,
    hashCalendarExportToken
} from '../../../src/services/calendar-export/calendar-export-token';
import {
    addDaysToDate,
    buildEventUid,
    buildFeedEtag,
    serializeIcalFeed
} from '../../../src/services/calendar-export/ical-feed';

const ACCOMMODATION = '33333333-3333-4333-8333-333333333333';
const STAMP = new Date('2026-12-01T10:20:30.000Z');

describe('serializeIcalFeed', () => {
    it('writes one all-day event per blocked date with an exclusive next-day DTEND', () => {
        const body = serializeIcalFeed({
            accommodationId: ACCOMMODATION,
            blocks: [{ date: '2026-03-05', updatedAt: STAMP }]
        });

        expect(body).toContain('DTSTART;VALUE=DATE:20260305\r\n');
        expect(body).toContain('DTEND;VALUE=DATE:20260306\r\n');
        expect(body).toContain('DTSTAMP:20261201T102030Z\r\n');
        expect(body.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n')).toBe(true);
        expect(body.endsWith('END:VEVENT\r\nEND:VCALENDAR\r\n')).toBe(true);
    });

    it('rolls the exclusive end over month, year and leap-day boundaries', () => {
        const body = serializeIcalFeed({
            accommodationId: ACCOMMODATION,
            blocks: [
                { date: '2027-12-31', updatedAt: STAMP },
                { date: '2028-02-28', updatedAt: STAMP },
                { date: '2028-02-29', updatedAt: STAMP }
            ]
        });

        expect(body).toContain('DTSTART;VALUE=DATE:20271231\r\nDTEND;VALUE=DATE:20280101');
        expect(body).toContain('DTSTART;VALUE=DATE:20280228\r\nDTEND;VALUE=DATE:20280229');
        expect(body).toContain('DTSTART;VALUE=DATE:20280229\r\nDTEND;VALUE=DATE:20280301');
    });

    it('is a valid empty calendar when there are no blocks', () => {
        const body = serializeIcalFeed({ accommodationId: ACCOMMODATION, blocks: [] });

        expect(body).not.toContain('BEGIN:VEVENT');
        expect(body).toContain('BEGIN:VCALENDAR');
        expect(body.endsWith('END:VCALENDAR\r\n')).toBe(true);
    });

    it('drops invalid dates and collapses duplicates instead of emitting a broken feed', () => {
        const body = serializeIcalFeed({
            accommodationId: ACCOMMODATION,
            blocks: [
                { date: '2026-13-45', updatedAt: STAMP },
                { date: 'garbage', updatedAt: STAMP },
                { date: '2026-03-05', updatedAt: STAMP },
                { date: '2026-03-05', updatedAt: STAMP }
            ]
        });

        expect(body.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    });

    it('is byte-identical for an unchanged calendar and changes when a block is added or removed', () => {
        const one = { date: '2026-03-05', updatedAt: STAMP };
        const two = { date: '2026-03-06', updatedAt: STAMP };
        const base = serializeIcalFeed({ accommodationId: ACCOMMODATION, blocks: [one] });
        const same = serializeIcalFeed({ accommodationId: ACCOMMODATION, blocks: [one] });
        const added = serializeIcalFeed({ accommodationId: ACCOMMODATION, blocks: [one, two] });
        const removed = serializeIcalFeed({ accommodationId: ACCOMMODATION, blocks: [] });

        expect(same).toBe(base);
        expect(buildFeedEtag({ body: same })).toBe(buildFeedEtag({ body: base }));
        expect(buildFeedEtag({ body: added })).not.toBe(buildFeedEtag({ body: base }));
        expect(buildFeedEtag({ body: removed })).not.toBe(buildFeedEtag({ body: base }));
    });

    it('carries no owner, guest, booking or listing identifiers', () => {
        const body = serializeIcalFeed({
            accommodationId: ACCOMMODATION,
            blocks: [{ date: '2026-03-05', updatedAt: STAMP }]
        });

        expect(body).not.toContain(ACCOMMODATION);
        expect(body).not.toMatch(/ATTENDEE|ORGANIZER|DESCRIPTION|LOCATION|CONTACT/);
    });
});

describe('buildEventUid', () => {
    it('is deterministic per listing and date, opaque and distinct across dates', () => {
        const a = buildEventUid({ accommodationId: ACCOMMODATION, date: '2026-03-05' });

        expect(buildEventUid({ accommodationId: ACCOMMODATION, date: '2026-03-05' })).toBe(a);
        expect(buildEventUid({ accommodationId: ACCOMMODATION, date: '2026-03-06' })).not.toBe(a);
        expect(a).toMatch(/^[0-9a-f]{32}@hospeda\.com\.ar$/);
    });
});

describe('addDaysToDate', () => {
    it('adds days without drifting across a DST change or a leap day', () => {
        expect(addDaysToDate({ date: '2028-02-28', days: 2 })).toBe('2028-03-01');
        expect(addDaysToDate({ date: '2026-12-06', days: 366 })).toBe('2027-12-07');
    });
});

describe('calendar export token', () => {
    it('mints a 43 character base64url token whose digest is what gets stored', () => {
        const { token, digest } = generateCalendarExportToken();

        expect(CalendarExportTokenSchema.safeParse(token).success).toBe(true);
        expect(digest).toBe(hashCalendarExportToken({ token }).digest);
        expect(digest).not.toContain(token);
        expect(digest).toMatch(/^[0-9a-f]{64}$/);
    });

    it('never mints the same token twice', () => {
        expect(generateCalendarExportToken().token).not.toBe(generateCalendarExportToken().token);
    });
});
