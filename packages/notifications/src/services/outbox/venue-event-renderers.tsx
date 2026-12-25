import { z } from 'zod';
import { VenueEventChanged } from '../../templates/venue-events/VenueEventChanged.js';
import { VenueEventReminder } from '../../templates/venue-events/VenueEventReminder.js';
import { VenueNewEventsDigest } from '../../templates/venue-events/VenueNewEventsDigest.js';
import { NotificationType } from '../../types/notification.types.js';
import type { OutboxMailRenderer } from './email-outbox-delivery.service.js';

/** Path of the public one-click unsubscribe route of the venue notices (HOS-2267 6.5). */
export const VENUE_NOTIFICATIONS_UNSUBSCRIBE_PATH =
    '/api/v1/public/venue-notifications/unsubscribe';

/** Path of the public «Avisame para la próxima fecha» route of the suspension notice (HOS-2267 OQ-6). */
export const VENUE_NOTIFICATIONS_REARM_PATH = '/api/v1/public/venue-notifications/rearm';

/** Anchor of the events section of the venue page (`VenueEvents.astro`). */
export const VENUE_EVENTS_ANCHOR = 'venue-venue-events';

const LOCALE = z.enum(['es', 'en', 'pt']);
const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const TIME = z.string().regex(/^\d{2}:\d{2}$/);
/** Only web links: a stored `javascript:` URL must never reach a mail button. */
const HTTP_URL = z.string().regex(/^https?:\/\/\S+$/i);

/** The three event kinds a change notice can announce, most severe first. */
export const VENUE_EVENT_CHANGE_KINDS = ['suspended', 'rescheduled', 'resumed'] as const;

/** One of {@link VENUE_EVENT_CHANGE_KINDS}. */
export type VenueEventChangeKind = (typeof VENUE_EVENT_CHANGE_KINDS)[number];

/** Fields that say when an event happens, shared by the digest and the change notice. */
const scheduleShape = {
    recurrence: z.enum(['once', 'weekly']),
    /** Day of a `once` event, `YYYY-MM-DD`. */
    date: DATE.nullable(),
    /** Day of the week of a `weekly` event, `0` = Sunday ... `6` = Saturday. */
    weekday: z.number().int().min(0).max(6).nullable(),
    /** Start, venue time, `HH:MM`. */
    startTime: TIME,
    /** End, venue time, `HH:MM`. */
    endTime: TIME.nullable()
};

/** A `once` event needs its date and a `weekly` one its weekday. */
function isCoherentSchedule(value: {
    readonly recurrence: 'once' | 'weekly';
    readonly date: string | null;
    readonly weekday: number | null;
}): boolean {
    return value.recurrence === 'once' ? value.date !== null : value.weekday !== null;
}

const COHERENCE_MESSAGE = 'A once event needs a date and a weekly event needs a weekday';

/** When an event happens (venue time). */
export const VenueEventScheduleSchema = z
    .strictObject(scheduleShape)
    .refine(isCoherentSchedule, COHERENCE_MESSAGE);

/** Payload of `venue_event_reminder` (HOS-2267), captured when the row is enqueued. */
export const VenueEventReminderPayloadSchema = z.strictObject({
    locale: LOCALE,
    venueName: z.string().min(1),
    venueSlug: z.string().min(1),
    eventTitle: z.string().min(1),
    /** The calendar day of the occurrence being reminded, `YYYY-MM-DD`. */
    occurrenceDate: DATE,
    startTime: TIME,
    endTime: TIME.nullable(),
    ticketUrl: HTTP_URL.nullable(),
    /** Stable HMAC token of the subscription (`k = 'venue_event'`). */
    unsubscribeToken: z.string().min(1)
});

/** One new event inside a digest venue. */
export const VenueNewEventsDigestEventSchema = z
    .strictObject({
        title: z.string().min(1),
        ...scheduleShape,
        ticketUrl: HTTP_URL.nullable()
    })
    .refine(isCoherentSchedule, COHERENCE_MESSAGE);

/** One followed venue inside a digest. */
export const VenueNewEventsDigestVenueSchema = z.strictObject({
    venueName: z.string().min(1),
    venueSlug: z.string().min(1),
    /** Stable HMAC token of the follow (`k = 'venue_follow'`): the one-click unfollow. */
    followToken: z.string().min(1),
    /** Events beyond the ones listed ("and N more"). */
    moreCount: z.number().int().min(0),
    events: z.array(VenueNewEventsDigestEventSchema).min(1)
});

/** Payload of `venue_new_events_digest` (HOS-2268), captured when the row is enqueued. */
export const VenueNewEventsDigestPayloadSchema = z.strictObject({
    locale: LOCALE,
    venues: z.array(VenueNewEventsDigestVenueSchema).min(1),
    /** Absolute URL of "Mi cuenta > Avisos de locales". */
    manageUrl: HTTP_URL
});

/** Payload of `venue_event_changed` (HOS-2269), captured when the row is enqueued. */
export const VenueEventChangedPayloadSchema = z
    .strictObject({
        locale: LOCALE,
        venueName: z.string().min(1),
        venueSlug: z.string().min(1),
        eventTitle: z.string().min(1),
        kind: z.enum(VENUE_EVENT_CHANGE_KINDS),
        before: VenueEventScheduleSchema,
        after: VenueEventScheduleSchema,
        /** The suspended date, `YYYY-MM-DD`; required when `kind` is `suspended`. */
        suspendedForDate: DATE.nullable(),
        unsubscribeToken: z.string().min(1),
        /**
         * Signed, expiring token of the «Avisame para la próxima fecha» button (HOS-2267 OQ-6).
         * Only a suspension of a weekly event carries one.
         */
        rearmToken: z.string().min(1).optional()
    })
    .refine((value) => value.kind !== 'suspended' || value.suspendedForDate !== null, {
        message: 'A suspension notice needs the suspended date'
    });

/** When an event happens (venue time). */
export type VenueEventSchedule = z.infer<typeof VenueEventScheduleSchema>;
/** Payload of `venue_event_reminder`. */
export type VenueEventReminderPayload = z.infer<typeof VenueEventReminderPayloadSchema>;
/** One new event inside a digest venue. */
export type VenueNewEventsDigestPayloadEvent = z.infer<typeof VenueNewEventsDigestEventSchema>;
/** One followed venue inside a digest. */
export type VenueNewEventsDigestPayloadVenue = z.infer<typeof VenueNewEventsDigestVenueSchema>;
/** Payload of `venue_new_events_digest`. */
export type VenueNewEventsDigestPayload = z.infer<typeof VenueNewEventsDigestPayloadSchema>;
/** Payload of `venue_event_changed`. */
export type VenueEventChangedPayload = z.infer<typeof VenueEventChangedPayloadSchema>;

/** Locale of a venue-event mail. */
export type VenueEventMailLocale = z.infer<typeof LOCALE>;

/** Facts of the reminder copy. */
export type VenueEventReminderCopyInput = Pick<
    VenueEventReminderPayload,
    'locale' | 'venueName' | 'eventTitle' | 'occurrenceDate' | 'startTime' | 'endTime'
>;

/** Localized copy of the reminder mail. */
export interface VenueEventReminderCopy {
    readonly subject: string;
    readonly preview: string;
    readonly heading: string;
    readonly body: string;
    /** Long date and hour of the occurrence, Argentina time. */
    readonly whenLine: string;
    readonly cta: string;
    readonly ticketCta: string;
    readonly unsubscribe: string;
    readonly footer: string;
}

/** Facts of the digest copy. */
export interface VenueNewEventsDigestCopyInput {
    readonly locale: VenueEventMailLocale;
    readonly venues: ReadonlyArray<{
        readonly venueName: string;
        readonly moreCount: number;
        readonly events: ReadonlyArray<{
            readonly title: string;
            readonly schedule: VenueEventSchedule;
        }>;
    }>;
}

/** Localized copy of the digest mail, one entry per input venue and per input event, in order. */
export interface VenueNewEventsDigestCopy {
    readonly subject: string;
    readonly preview: string;
    readonly heading: string;
    readonly intro: string;
    readonly venues: ReadonlyArray<{
        readonly heading: string;
        readonly events: ReadonlyArray<{
            readonly title: string;
            readonly whenLine: string;
            readonly ticketCta: string;
        }>;
        /** "and N more" line; `null` when `moreCount` is 0. */
        readonly more: string | null;
        readonly cta: string;
        readonly unfollow: string;
    }>;
    readonly manage: string;
    readonly footer: string;
}

/** Facts of the change copy. */
export interface VenueEventChangedCopyInput {
    readonly locale: VenueEventMailLocale;
    readonly venueName: string;
    readonly eventTitle: string;
    readonly kind: VenueEventChangeKind;
    readonly before: VenueEventSchedule;
    readonly after: VenueEventSchedule;
    readonly suspendedForDate: string | null;
}

/** Localized copy of the change mail. */
export interface VenueEventChangedCopy {
    readonly subject: string;
    readonly preview: string;
    readonly heading: string;
    readonly paragraphs: readonly string[];
    /** Before and after of the schedule; `null` when the schedule did not change. */
    readonly beforeAfter: {
        readonly beforeLabel: string;
        readonly before: string;
        readonly afterLabel: string;
        readonly after: string;
    } | null;
    readonly cta: string;
    /** Label of the re-arm button; shown only when the payload carries a `rearmToken`. */
    readonly rearmCta: string;
    /** One line under the re-arm button: no answer means no more notices. */
    readonly rearmNote: string;
    readonly unsubscribe: string;
    readonly footer: string;
}

/** Resolves the copy of the three venue-event mails without coupling notifications to i18n. */
export interface VenueEventMailCopyResolver {
    readonly reminder: (input: VenueEventReminderCopyInput) => VenueEventReminderCopy;
    readonly digest: (input: VenueNewEventsDigestCopyInput) => VenueNewEventsDigestCopy;
    readonly changed: (input: VenueEventChangedCopyInput) => VenueEventChangedCopy;
}

/** Input of {@link createVenueEventRenderers}. */
export interface CreateVenueEventRenderersInput {
    /** Public site URL the buttons point into. */
    readonly siteUrl: string;
    /**
     * API origin that serves the one-click unsubscribe route. Defaults to `siteUrl`, which
     * only works where the web app proxies `/api`; production passes `HOSPEDA_API_URL`.
     */
    readonly apiUrl?: string;
    /** Turns the payload facts into localized copy. */
    readonly resolveCopy: VenueEventMailCopyResolver;
}

function trimSlash(value: string): string {
    return value.replace(/\/+$/, '');
}

/**
 * Builds the absolute one-click unsubscribe URL of a notice.
 *
 * @param input.apiUrl - API origin
 * @param input.token - Stable HMAC token (event subscription or venue follow)
 * @param input.locale - Locale the confirmation page is shown in
 * @returns The absolute URL
 */
export function buildVenueUnsubscribeUrl(input: {
    readonly apiUrl: string;
    readonly token: string;
    readonly locale: VenueEventMailLocale;
}): string {
    const query = new URLSearchParams({ token: input.token, locale: input.locale });
    return `${trimSlash(input.apiUrl)}${VENUE_NOTIFICATIONS_UNSUBSCRIBE_PATH}?${query.toString()}`;
}

/**
 * Builds the absolute URL of the «Avisame para la próxima fecha» link.
 *
 * @param input.apiUrl - API origin
 * @param input.token - Signed re-arm token
 * @param input.locale - Locale the confirmation page is shown in
 * @returns The absolute URL
 */
export function buildVenueRearmUrl(input: {
    readonly apiUrl: string;
    readonly token: string;
    readonly locale: VenueEventMailLocale;
}): string {
    const query = new URLSearchParams({ token: input.token, locale: input.locale });
    return `${trimSlash(input.apiUrl)}${VENUE_NOTIFICATIONS_REARM_PATH}?${query.toString()}`;
}

function parseOrThrow<T>(schema: z.ZodType<T>, payload: unknown, name: string): T {
    const parsed = schema.safeParse(payload);
    if (!parsed.success) throw new TypeError(`Invalid ${name} payload`);
    return parsed.data;
}

/**
 * Renderers of the three venue-event mails (HOS-2267 reminder, HOS-2268 digest, HOS-2269
 * change notice), keyed by their `NotificationType` template id. Every mail carries its
 * one-click unsubscribe link (the digest, one per venue).
 *
 * @param input - Site and API origins and the copy resolver
 * @returns The renderers, keyed by outbox template
 */
export function createVenueEventRenderers(
    input: CreateVenueEventRenderersInput
): Readonly<Record<string, OutboxMailRenderer>> {
    const siteUrl = trimSlash(input.siteUrl);
    const apiUrl = trimSlash(input.apiUrl ?? input.siteUrl);
    const venueEventsUrl = (locale: VenueEventMailLocale, slug: string): string =>
        `${siteUrl}/${locale}/comer-y-salir/${encodeURIComponent(slug)}#${VENUE_EVENTS_ANCHOR}`;

    return {
        [NotificationType.VENUE_EVENT_REMINDER]: ({ row }) => {
            const data = parseOrThrow(
                VenueEventReminderPayloadSchema,
                row.payload,
                'venue event reminder'
            );
            const copy = input.resolveCopy.reminder(data);
            return {
                subject: copy.subject,
                react: (
                    <VenueEventReminder
                        {...copy}
                        locale={data.locale}
                        ctaUrl={venueEventsUrl(data.locale, data.venueSlug)}
                        ticketUrl={data.ticketUrl}
                        unsubscribeUrl={buildVenueUnsubscribeUrl({
                            apiUrl,
                            token: data.unsubscribeToken,
                            locale: data.locale
                        })}
                    />
                )
            };
        },
        [NotificationType.VENUE_NEW_EVENTS_DIGEST]: ({ row }) => {
            const data = parseOrThrow(
                VenueNewEventsDigestPayloadSchema,
                row.payload,
                'venue new events digest'
            );
            const copy = input.resolveCopy.digest({
                locale: data.locale,
                venues: data.venues.map((venue) => ({
                    venueName: venue.venueName,
                    moreCount: venue.moreCount,
                    events: venue.events.map(({ title, ticketUrl: _ticketUrl, ...schedule }) => ({
                        title,
                        schedule
                    }))
                }))
            });
            return {
                subject: copy.subject,
                react: (
                    <VenueNewEventsDigest
                        locale={data.locale}
                        preview={copy.preview}
                        heading={copy.heading}
                        intro={copy.intro}
                        manage={copy.manage}
                        manageUrl={data.manageUrl}
                        footer={copy.footer}
                        venues={data.venues.map((venue, venueIndex) => {
                            const venueCopy = copy.venues[venueIndex];
                            if (!venueCopy) throw new TypeError('Digest copy lacks a venue');
                            return {
                                heading: venueCopy.heading,
                                more: venueCopy.more,
                                cta: venueCopy.cta,
                                ctaUrl: venueEventsUrl(data.locale, venue.venueSlug),
                                unfollow: venueCopy.unfollow,
                                unfollowUrl: buildVenueUnsubscribeUrl({
                                    apiUrl,
                                    token: venue.followToken,
                                    locale: data.locale
                                }),
                                events: venue.events.map((event, eventIndex) => {
                                    const eventCopy = venueCopy.events[eventIndex];
                                    if (!eventCopy)
                                        throw new TypeError('Digest copy lacks an event');
                                    return {
                                        title: eventCopy.title,
                                        whenLine: eventCopy.whenLine,
                                        ticketCta: eventCopy.ticketCta,
                                        ticketUrl: event.ticketUrl
                                    };
                                })
                            };
                        })}
                    />
                )
            };
        },
        [NotificationType.VENUE_EVENT_CHANGED]: ({ row }) => {
            const data = parseOrThrow(
                VenueEventChangedPayloadSchema,
                row.payload,
                'venue event changed'
            );
            const copy = input.resolveCopy.changed(data);
            return {
                subject: copy.subject,
                react: (
                    <VenueEventChanged
                        {...copy}
                        locale={data.locale}
                        ctaUrl={venueEventsUrl(data.locale, data.venueSlug)}
                        rearmUrl={
                            data.rearmToken
                                ? buildVenueRearmUrl({
                                      apiUrl,
                                      token: data.rearmToken,
                                      locale: data.locale
                                  })
                                : null
                        }
                        unsubscribeUrl={buildVenueUnsubscribeUrl({
                            apiUrl,
                            token: data.unsubscribeToken,
                            locale: data.locale
                        })}
                    />
                )
            };
        }
    };
}
