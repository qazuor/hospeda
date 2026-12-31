/**
 * Digest of an external calendar (HOS-4085).
 *
 * Tells whether two connections read the same calendar without storing its URL in the
 * clear: a feed URL embeds a token, so it works as a password. The digest is an HMAC keyed
 * by the credential vault, so a copy of the table alone cannot be tested against URLs.
 *
 * **SECURITY**: nothing here logs a URL, nor puts one in an error.
 *
 * @module services/calendar-sync/calendar-feed-digest
 */

import { OccupancySourceEnum, ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '@repo/service-core';
import { env } from '../../utils/env.js';
import { hmacWithVaultKey } from '../../utils/oauth-vault.js';

/** Separates these digests from any other use of the vault key. */
const DIGEST_CONTEXT = 'hospeda:calendar-feed:v1';

/** Path under which the API publishes the calendars Hospeda exports. */
const OWN_EXPORT_PATH = '/api/v1/public/calendar-exports/';

/** Google's alias of the account's main calendar: it names a different one per account. */
const PRIMARY_CALENDAR_ALIAS = 'primary';

/** Hosts that publish the calendars of Google in iCal format. */
const GOOGLE_ICAL_HOSTS: ReadonlySet<string> = new Set(['calendar.google.com', 'www.google.com']);

/** Path of a Google iCal address, public or secret: the first group is the calendar id. */
const GOOGLE_ICAL_PATH = /^\/calendar\/ical\/([^/]+)\/[^/]+\/[^/]+$/;

/** Parses a feed URL. The native error carries the URL in `input`, so it is not reused. */
function parseFeedUrl(feedUrl: string): URL {
    const parsed = URL.canParse(feedUrl.trim()) ? new URL(feedUrl.trim()) : null;
    if (parsed === null) throw new Error('The calendar feed URL is not a valid URL');
    return parsed;
}

/**
 * Normalizes a feed URL: scheme and host in lower case and no fragment. The path and the
 * parameters stay as they are, because they identify the calendar.
 *
 * @param input.feedUrl - The feed URL. MUST NOT be logged.
 * @returns The normalized URL. MUST NOT be logged.
 * @throws {Error} When it is not a URL; the message does not include it.
 */
export function normalizeFeedUrl({ feedUrl }: { readonly feedUrl: string }): string {
    const url = parseFeedUrl(feedUrl);
    url.hash = '';
    return url.href;
}

/** Digest of a calendar, kept apart by how it is read: a feed URL or a Google calendar id. */
const buildDigest = (kind: 'ICAL' | OccupancySourceEnum.GOOGLE_CALENDAR, value: string): string =>
    hmacWithVaultKey({ context: DIGEST_CONTEXT, value: `${kind}\n${value}` });

/** Host of a URL without the trailing dot of a fully qualified name. */
const hostOf = (url: URL): string => url.hostname.replace(/\.$/, '');

/** The id of the Google calendar an iCal address publishes, or `null` when it is not one. */
function googleCalendarIdOf(feedUrl: string): string | null {
    const url = parseFeedUrl(feedUrl);
    if (!GOOGLE_ICAL_HOSTS.has(hostOf(url))) return null;
    const segment = GOOGLE_ICAL_PATH.exec(url.pathname)?.[1];
    const calendarId = segment === undefined ? null : decodePath(segment);
    return calendarId === PRIMARY_CALENDAR_ALIAS ? null : calendarId;
}

/**
 * Digest of an iCal feed. The platform the owner chose is not part of it: the same URL is the same
 * calendar, whether it was connected as Airbnb or as another one.
 *
 * The iCal address of a Google calendar carries its id, so it gets the digest of that calendar:
 * pasting the address and connecting the account are two ways to read the same one (AC-7.3).
 *
 * @param input.feedUrl - The feed URL. MUST NOT be logged.
 * @returns 64 hexadecimal characters.
 */
export function buildIcalFeedDigest({ feedUrl }: { readonly feedUrl: string }): string {
    const googleCalendarId = googleCalendarIdOf(feedUrl);
    return googleCalendarId === null
        ? buildDigest('ICAL', normalizeFeedUrl({ feedUrl }))
        : buildGoogleFeedDigest({ calendarId: googleCalendarId });
}

/**
 * Digest of a Google calendar. The account is not part of it: a calendar shared between two
 * accounts is one calendar.
 *
 * @param input.calendarId - The real calendar id, never the `primary` alias.
 * @returns 64 hexadecimal characters.
 * @throws {Error} When it receives the alias.
 */
export function buildGoogleFeedDigest({ calendarId }: { readonly calendarId: string }): string {
    if (calendarId === PRIMARY_CALENDAR_ALIAS) {
        throw new Error('The primary alias must be resolved to a calendar id first');
    }
    return buildDigest(OccupancySourceEnum.GOOGLE_CALENDAR, calendarId);
}

/** Decodes a path, or returns it as it came when its escapes are broken. */
function decodePath(path: string): string {
    try {
        return decodeURIComponent(path);
    } catch {
        return path;
    }
}

/**
 * Refuses a feed that is one of the calendars Hospeda exports: importing it would block a
 * unit with Hospeda's own occupancy.
 *
 * @param input.feedUrl - The feed URL. MUST NOT be logged.
 * @throws {ServiceError} `CALENDAR_SELF_IMPORT` (422).
 */
export function assertNotOwnExport({ feedUrl }: { readonly feedUrl: string }): void {
    const url = parseFeedUrl(feedUrl);
    if (
        hostOf(url) === hostOf(new URL(env.HOSPEDA_API_URL)) &&
        decodePath(url.pathname).startsWith(OWN_EXPORT_PATH)
    ) {
        throw new ServiceError(
            ServiceErrorCode.CALENDAR_SELF_IMPORT,
            'That is a calendar exported by Hospeda. Paste the one of the other platform.'
        );
    }
}
