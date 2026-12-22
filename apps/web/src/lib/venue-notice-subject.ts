/**
 * @file venue-notice-subject.ts
 * @description What a venue-notice unsubscribe link refers to (HOS-3196). The one-click link of an
 * event reminder says «Dejar de recibir avisos de este evento», so the confirmation pages must talk
 * about that event too, with its name when it is known, and keep the generic wording for any other
 * token kind.
 */
import { z } from 'zod';
import { getApiUrl } from '@/lib/env';

/** Token kind of a single event reminder subscription, as the API names it. */
export const VENUE_EVENT_NOTICE_KIND = 'venue_event';

/** Longest event name carried between the pages; longer names are cut. */
const MAX_EVENT_TITLE_LENGTH = 120;

/** What the API answers for a verified token. */
const SubjectSchema = z.object({
    kind: z.string(),
    eventTitle: z.string().nullable().optional()
});

/** The subject of a venue-notice token, reduced to what the pages need. */
export interface VenueNoticeSubject {
    /** `true` when the token unsubscribes ONE event reminder. */
    readonly isEvent: boolean;
    /** Name of the event, `null` when unknown. */
    readonly eventTitle: string | null;
}

/** The generic subject: any token that is not an event reminder, or one that could not be read. */
export const GENERIC_VENUE_NOTICE_SUBJECT: VenueNoticeSubject = {
    isEvent: false,
    eventTitle: null
};

/**
 * Builds a subject from the raw kind and title, trimming and bounding the title.
 *
 * @param input.kind - Token kind, or `null` when unknown.
 * @param input.eventTitle - Event name, or `null`.
 * @returns The subject; generic unless the kind is an event reminder.
 */
export function buildVenueNoticeSubject({
    kind,
    eventTitle
}: {
    readonly kind: string | null | undefined;
    readonly eventTitle: string | null | undefined;
}): VenueNoticeSubject {
    if (kind !== VENUE_EVENT_NOTICE_KIND) return GENERIC_VENUE_NOTICE_SUBJECT;
    const title = (eventTitle ?? '').trim().slice(0, MAX_EVENT_TITLE_LENGTH);
    return { isEvent: true, eventTitle: title === '' ? null : title };
}

/**
 * Asks the API what a token would unsubscribe, without changing anything. Never throws: any
 * failure (no token, bad token, network) yields the generic subject so the page keeps working.
 *
 * @param input.token - The unsubscribe token of the mail link.
 * @param input.apiUrl - API base URL; defaults to the server-side env.
 * @returns The subject of the token.
 */
export async function fetchVenueNoticeSubject({
    token,
    apiUrl
}: {
    readonly token: string;
    readonly apiUrl?: string;
}): Promise<VenueNoticeSubject> {
    if (!token) return GENERIC_VENUE_NOTICE_SUBJECT;
    try {
        const response = await fetch(
            `${(apiUrl ?? getApiUrl()).replace(/\/$/, '')}/api/v1/public/venue-notifications/unsubscribe/preview`,
            {
                method: 'POST',
                headers: { 'content-type': 'application/json', Accept: 'application/json' },
                body: JSON.stringify({ token }),
                signal: AbortSignal.timeout(3000)
            }
        );
        if (!response.ok) return GENERIC_VENUE_NOTICE_SUBJECT;
        const envelope = z
            .object({ success: z.literal(true), data: SubjectSchema })
            .safeParse(await response.json());
        if (!envelope.success) return GENERIC_VENUE_NOTICE_SUBJECT;
        return buildVenueNoticeSubject(envelope.data.data);
    } catch {
        return GENERIC_VENUE_NOTICE_SUBJECT;
    }
}

/**
 * Reads the subject the confirmation island hands to `baja-confirmada` in the query string.
 *
 * @param input.searchParams - Query of the confirmation page.
 * @returns The subject; generic when the island passed none.
 */
export function readVenueNoticeSubjectFromQuery({
    searchParams
}: {
    readonly searchParams: URLSearchParams;
}): VenueNoticeSubject {
    return buildVenueNoticeSubject({
        kind: searchParams.get('kind'),
        eventTitle: searchParams.get('event')
    });
}

/**
 * Builds the query string `baja-confirmada` reads back.
 *
 * @param input.kind - Token kind the API answered.
 * @param input.eventTitle - Event name the API answered.
 * @returns `?kind=...&event=...` for an event reminder, an empty string otherwise.
 */
export function buildVenueNoticeSubjectQuery({
    kind,
    eventTitle
}: {
    readonly kind: string | null | undefined;
    readonly eventTitle: string | null | undefined;
}): string {
    const subject = buildVenueNoticeSubject({ kind, eventTitle });
    if (!subject.isEvent) return '';
    const params = new URLSearchParams({ kind: VENUE_EVENT_NOTICE_KIND });
    if (subject.eventTitle) params.set('event', subject.eventTitle);
    return `?${params.toString()}`;
}
