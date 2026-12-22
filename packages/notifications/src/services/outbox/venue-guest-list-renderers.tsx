import { z } from 'zod';
import { VenueGuestListNotice } from '../../templates/venue-guest-list/venue-guest-list-notice.js';
import type { OutboxMailRenderer } from './email-outbox-delivery.service.js';

/** Outbox template of the sign-up confirmation sent to the tourist (HOS-2274). */
export const VENUE_GUEST_LIST_CONFIRMED_TEMPLATE = 'venue.guest-list-confirmed';
/** Outbox template of the cancellation the venue makes, sent to the tourist (HOS-2274). */
export const VENUE_GUEST_LIST_CANCELLED_BY_VENUE_TEMPLATE = 'venue.guest-list-cancelled-by-venue';
/** Outbox template of the cancellation the tourist makes, sent to the venue owner (HOS-2274). */
export const VENUE_GUEST_LIST_CANCELLED_BY_GUEST_TEMPLATE = 'venue.guest-list-cancelled-by-guest';

/** The three guest-list mails. */
export const VENUE_GUEST_LIST_MAIL_KINDS = [
    'CONFIRMED',
    'CANCELLED_BY_VENUE',
    'CANCELLED_BY_GUEST'
] as const;

/** One of {@link VENUE_GUEST_LIST_MAIL_KINDS}. */
export type VenueGuestListMailKind = (typeof VENUE_GUEST_LIST_MAIL_KINDS)[number];

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const TIME = z.string().regex(/^\d{2}:\d{2}$/);

const base = {
    entryId: z.string().min(1),
    locale: z.enum(['es', 'en', 'pt']),
    eventTitle: z.string().min(1),
    venueName: z.string().min(1),
    /** The calendar day of the occurrence the guest signed up for, `YYYY-MM-DD`. */
    occurrenceDate: DATE,
    /** When the occurrence starts, venue time, `HH:MM`. */
    startTime: TIME
};

/** Payload of `venue.guest-list-confirmed`: the guest's own sign-up, door code included. */
export const VenueGuestListConfirmedPayloadSchema = z.strictObject({
    ...base,
    /** The day the list closes, `YYYY-MM-DD` (the day before the event when the offset crosses midnight). */
    closesDate: DATE,
    /** The time the list closes, venue time, `HH:MM`. */
    closesTime: TIME,
    partySize: z.number().int().min(1),
    shortCode: z.string().min(1)
});

/** Payload of `venue.guest-list-cancelled-by-venue`: no door code, the entry is void. */
export const VenueGuestListCancelledByVenuePayloadSchema = z.strictObject({ ...base });

/**
 * Payload of `venue.guest-list-cancelled-by-guest`, read by the venue owner. It carries the
 * display name and the party size only: never the guest's email, and never the door code.
 */
export const VenueGuestListCancelledByGuestPayloadSchema = z.strictObject({
    ...base,
    guestName: z.string().min(1),
    partySize: z.number().int().min(1)
});

/** Payload of `venue.guest-list-confirmed`. */
export type VenueGuestListConfirmedPayload = z.infer<typeof VenueGuestListConfirmedPayloadSchema>;
/** Payload of `venue.guest-list-cancelled-by-venue`. */
export type VenueGuestListCancelledByVenuePayload = z.infer<
    typeof VenueGuestListCancelledByVenuePayloadSchema
>;
/** Payload of `venue.guest-list-cancelled-by-guest`. */
export type VenueGuestListCancelledByGuestPayload = z.infer<
    typeof VenueGuestListCancelledByGuestPayloadSchema
>;

/** Facts the API turns into localized copy. Fields a kind does not use are `null`. */
export interface VenueGuestListMailCopyInput {
    readonly locale: 'es' | 'en' | 'pt';
    readonly kind: VenueGuestListMailKind;
    readonly eventTitle: string;
    readonly venueName: string;
    readonly occurrenceDate: string;
    readonly startTime: string;
    /** Day the list closes; `null` unless the kind is `CONFIRMED`. */
    readonly closesDate: string | null;
    /** Time the list closes; `null` unless the kind is `CONFIRMED`. */
    readonly closesTime: string | null;
    /** People signed up; `null` for `CANCELLED_BY_VENUE`. */
    readonly partySize: number | null;
    /** The guest's display name; `null` unless the kind is `CANCELLED_BY_GUEST`. */
    readonly guestName: string | null;
}

/** Localized copy of the mail. */
export interface VenueGuestListMailCopy {
    readonly subject: string;
    readonly preview: string;
    readonly heading: string;
    readonly paragraphs: readonly string[];
    readonly cta: string;
}

/** Resolves the copy without coupling notifications to an i18n package. */
export type VenueGuestListMailCopyResolver = (
    input: VenueGuestListMailCopyInput
) => VenueGuestListMailCopy;

/** Where the tourist's mails send the reader: their entries in Mi Cuenta. */
const GUEST_ACCOUNT_PATH = 'mi-cuenta/reservas/';
/** Where the owner's mail sends the reader: their venue listings in Mi Cuenta. */
const OWNER_ACCOUNT_PATH = 'mi-cuenta/comercio/';

/**
 * Renderers of the three guest-list mails (HOS-2274).
 *
 * @param input.siteUrl - The public site URL the call to action points into
 * @param input.resolveCopy - Turns the payload facts into localized copy
 * @returns The renderers, keyed by outbox template
 */
export function createVenueGuestListRenderers(input: {
    readonly siteUrl: string;
    readonly resolveCopy: VenueGuestListMailCopyResolver;
}): Readonly<Record<string, OutboxMailRenderer>> {
    const baseUrl = input.siteUrl.replace(/\/$/, '');
    const shared = (data: z.infer<z.ZodObject<typeof base>>) => ({
        locale: data.locale,
        eventTitle: data.eventTitle,
        venueName: data.venueName,
        occurrenceDate: data.occurrenceDate,
        startTime: data.startTime
    });
    return {
        [VENUE_GUEST_LIST_CONFIRMED_TEMPLATE]: ({ row }) => {
            const parsed = VenueGuestListConfirmedPayloadSchema.safeParse(row.payload);
            if (!parsed.success) throw new TypeError('Invalid venue guest list confirmed payload');
            const data = parsed.data;
            const copy = input.resolveCopy({
                ...shared(data),
                kind: 'CONFIRMED',
                closesDate: data.closesDate,
                closesTime: data.closesTime,
                partySize: data.partySize,
                guestName: null
            });
            return {
                subject: copy.subject,
                react: (
                    <VenueGuestListNotice
                        {...copy}
                        locale={data.locale}
                        ctaUrl={`${baseUrl}/${data.locale}/${GUEST_ACCOUNT_PATH}`}
                        code={data.shortCode}
                    />
                )
            };
        },
        [VENUE_GUEST_LIST_CANCELLED_BY_VENUE_TEMPLATE]: ({ row }) => {
            const parsed = VenueGuestListCancelledByVenuePayloadSchema.safeParse(row.payload);
            if (!parsed.success)
                throw new TypeError('Invalid venue guest list cancelled-by-venue payload');
            const data = parsed.data;
            const copy = input.resolveCopy({
                ...shared(data),
                kind: 'CANCELLED_BY_VENUE',
                closesDate: null,
                closesTime: null,
                partySize: null,
                guestName: null
            });
            return {
                subject: copy.subject,
                react: (
                    <VenueGuestListNotice
                        {...copy}
                        locale={data.locale}
                        ctaUrl={`${baseUrl}/${data.locale}/${GUEST_ACCOUNT_PATH}`}
                    />
                )
            };
        },
        [VENUE_GUEST_LIST_CANCELLED_BY_GUEST_TEMPLATE]: ({ row }) => {
            const parsed = VenueGuestListCancelledByGuestPayloadSchema.safeParse(row.payload);
            if (!parsed.success)
                throw new TypeError('Invalid venue guest list cancelled-by-guest payload');
            const data = parsed.data;
            const copy = input.resolveCopy({
                ...shared(data),
                kind: 'CANCELLED_BY_GUEST',
                closesDate: null,
                closesTime: null,
                partySize: data.partySize,
                guestName: data.guestName
            });
            return {
                subject: copy.subject,
                react: (
                    <VenueGuestListNotice
                        {...copy}
                        locale={data.locale}
                        ctaUrl={`${baseUrl}/${data.locale}/${OWNER_ACCOUNT_PATH}`}
                    />
                )
            };
        }
    };
}
