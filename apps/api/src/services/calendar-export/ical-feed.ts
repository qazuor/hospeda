/**
 * RFC 5545 serializer for the owner iCal export feed (HOS-2588).
 *
 * Pure: no I/O, no clock. The caller passes the blocked dates already read
 * from the accommodation's manual occupancy, and the output is a function of
 * those inputs alone, so an unchanged calendar yields byte-identical text and
 * therefore a stable ETag.
 *
 * The feed carries generic busy dates only: no owner, guest, booking, note or
 * source metadata. Each blocked date becomes one all-day `VEVENT` whose `DTEND`
 * is the exclusive next day, as the iCalendar spec requires for `VALUE=DATE`.
 *
 * @module services/calendar-export/ical-feed
 */

import { createHash } from 'node:crypto';

/** Domain part of every event UID. */
export const ICAL_UID_DOMAIN = 'hospeda.com.ar';

/** Calendar product id. */
export const ICAL_PRODID = '-//Hospeda//Availability Export//EN';

/** Text shown by the external calendar for a blocked day. Generic on purpose. */
export const ICAL_BLOCK_SUMMARY = 'Not available';

/** One blocked date of the feed. */
export interface IcalFeedBlock {
    /** The blocked day, `YYYY-MM-DD`. */
    readonly date: string;
    /** When the block row last changed; becomes the stable `DTSTAMP`. */
    readonly updatedAt: Date;
}

const CRLF = '\r\n';
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** `YYYY-MM-DD` to the basic `YYYYMMDD` form. */
const toBasicDate = (date: string): string => date.replaceAll('-', '');

/** `Date` to the basic UTC date-time `YYYYMMDDTHHMMSSZ`. */
const toBasicUtcDateTime = (value: Date): string =>
    `${value.toISOString().slice(0, 19).replaceAll('-', '').replaceAll(':', '')}Z`;

/**
 * Adds days to a `YYYY-MM-DD` date using UTC arithmetic, so the result never
 * shifts with the host timezone or a DST change.
 *
 * @param input.date - The base date.
 * @param input.days - Days to add (may be negative).
 * @returns The resulting `YYYY-MM-DD`.
 */
export function addDaysToDate(input: { readonly date: string; readonly days: number }): string {
    const base = Date.parse(`${input.date}T00:00:00Z`);
    return new Date(base + input.days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Deterministic opaque UID for one scope/date pair. A hash, so the UID leaks
 * neither the id nor the date and never changes. The hashed text is the one of
 * the feeds already published: changing it replaces every event out there.
 *
 * @param input.scopeId - The stored `uid_scope`, else the unit, else the common listing.
 * @param input.date - The blocked day, `YYYY-MM-DD`.
 */
export function buildEventUid(input: { readonly scopeId: string; readonly date: string }): string {
    const digest = createHash('sha256')
        .update(`hospeda-ical-export:${input.scopeId}:${input.date}`)
        .digest('hex')
        .slice(0, 32);
    return `${digest}@${ICAL_UID_DOMAIN}`;
}

/**
 * Serializes the blocked dates into a `VCALENDAR`. Invalid dates are dropped
 * and duplicates collapse to one event, so a bad row can never produce a
 * malformed feed. An empty list is a valid, empty calendar.
 *
 * @param input.scopeId - Used only to derive the opaque UIDs.
 * @param input.blocks - The blocked dates.
 * @returns The calendar text, CRLF terminated.
 */
export function serializeIcalFeed(input: {
    readonly scopeId: string;
    readonly blocks: readonly IcalFeedBlock[];
}): string {
    const byDate = new Map<string, IcalFeedBlock>();
    for (const block of input.blocks) {
        if (!DATE_PATTERN.test(block.date) || Number.isNaN(Date.parse(`${block.date}T00:00:00Z`))) {
            continue;
        }
        if (!byDate.has(block.date)) byDate.set(block.date, block);
    }

    const lines: string[] = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        `PRODID:${ICAL_PRODID}`,
        'CALSCALE:GREGORIAN',
        'METHOD:PUBLISH'
    ];

    for (const date of [...byDate.keys()].sort()) {
        const block = byDate.get(date) as IcalFeedBlock;
        lines.push(
            'BEGIN:VEVENT',
            `UID:${buildEventUid({ scopeId: input.scopeId, date })}`,
            `DTSTAMP:${toBasicUtcDateTime(block.updatedAt)}`,
            `DTSTART;VALUE=DATE:${toBasicDate(date)}`,
            `DTEND;VALUE=DATE:${toBasicDate(addDaysToDate({ date, days: 1 }))}`,
            `SUMMARY:${ICAL_BLOCK_SUMMARY}`,
            'TRANSP:OPAQUE',
            'STATUS:CONFIRMED',
            'END:VEVENT'
        );
    }

    lines.push('END:VCALENDAR');
    return `${lines.join(CRLF)}${CRLF}`;
}

/**
 * Opaque strong ETag for a feed body: a content hash, so it changes exactly
 * when the body does.
 *
 * @param input.body - The serialized calendar.
 * @returns The quoted ETag value.
 */
export function buildFeedEtag(input: { readonly body: string }): string {
    return `"${createHash('sha256').update(input.body).digest('hex').slice(0, 32)}"`;
}
