/**
 * Outbox-backed implementation of the venue guest-list notifier (HOS-2274).
 *
 * Three mails, all transactional and delivered through the email outbox:
 *
 * - `confirmed`: to the tourist on sign-up (event, date, closing time, party size, door code).
 * - `cancelledByVenue`: to the tourist when the venue cancels the entry (also the cancel-all on
 *   an event or venue delete or close).
 * - `cancelledByGuest`: to the venue owner when the tourist cancels. It names the display name and
 *   the party size ONLY: never the tourist's email, never the door code. The venue gets NO mail
 *   per sign-up (spec NG-4).
 *
 * Every fact is read here by `entryId`, so the service passes only an id. The payloads are
 * snapshots (event title, venue name, dates), so rendering never goes back to the database. The
 * dedup key is `(recipient, template, entry id)`: an entry is confirmed and cancelled once, and a
 * re-sign-up after a cancel is a new entry with a new id.
 *
 * Fire-and-forget safe: a failure is logged and swallowed, it never rolls back the entry.
 *
 * @module utils/venue-guest-list/notifier
 */

import {
    buildEmailDedupKey,
    buildEventOccurrence,
    emailOutboxModel,
    getDb,
    partnerApplicationModel,
    users,
    venueEventGuestLists,
    venueEvents,
    venueGuestListEntries,
    venues
} from '@repo/db';
import {
    VENUE_GUEST_LIST_CANCELLED_BY_GUEST_TEMPLATE,
    VENUE_GUEST_LIST_CANCELLED_BY_VENUE_TEMPLATE,
    VENUE_GUEST_LIST_CONFIRMED_TEMPLATE
} from '@repo/notifications';
import type { VenueGuestListNotifier } from '@repo/service-core';
import { eq } from 'drizzle-orm';
import { apiLogger } from '../logger.js';

/** Everything the three mails need, read by entry id. */
export interface VenueGuestListMailContext {
    readonly entryId: string;
    readonly guestUserId: string;
    readonly guestEmail: string | null;
    readonly guestName: string;
    readonly partySize: number;
    readonly shortCode: string;
    /** The occurrence's calendar day, `YYYY-MM-DD`. */
    readonly occurrenceDate: string;
    /** The occurrence's start, venue time, `HH:MM`. */
    readonly startTime: string;
    readonly closesBeforeStartMinutes: number;
    readonly eventTitle: string;
    readonly venueName: string;
    readonly ownerUserId: string;
    readonly ownerEmail: string | null;
}

/** One outbox row to write. */
export interface VenueGuestListOutboxMail {
    readonly recipientUserId: string;
    readonly recipientEmail: string;
    readonly template: string;
    readonly payload: Readonly<Record<string, unknown>>;
    readonly dedupKey: string;
}

/** Storage access, injectable so the mail rules are testable without a database. */
export interface VenueGuestListNotifierPorts {
    /** Reads the entry with its list, event, venue, guest and owner; `null` when it is gone. */
    readonly readContext: (input: {
        readonly entryId: string;
    }) => Promise<VenueGuestListMailContext | null>;
    /** The account language of an email address; `es` when it has none. */
    readonly readLocale: (input: { readonly email: string }) => Promise<'es' | 'en' | 'pt'>;
    /** Writes one outbox row; a repeated dedup key is a no-op. */
    readonly enqueue: (mail: VenueGuestListOutboxMail) => Promise<void>;
}

/** `HH:MM` of a Postgres `time` (`HH:MM:SS`). */
function toHourMinute(time: string): string {
    return time.slice(0, 5);
}

/**
 * The moment a list closes: the occurrence start minus the closing offset, as a venue calendar day
 * and `HH:MM`. Pure calendar arithmetic (UTC fields only, never a local-time hop), so an offset
 * that crosses midnight lands on the previous day.
 *
 * @param input.occurrenceDate - `YYYY-MM-DD`
 * @param input.startTime - `HH:MM` (a trailing `:SS` is ignored)
 * @param input.closesBeforeStartMinutes - Minutes before the start, 0 to 1440
 * @returns `closesDate` as `YYYY-MM-DD` and `closesTime` as `HH:MM`
 */
export function computeGuestListClosing(input: {
    readonly occurrenceDate: string;
    readonly startTime: string;
    readonly closesBeforeStartMinutes: number;
}): { readonly closesDate: string; readonly closesTime: string } {
    const [year = 0, month = 1, day = 1] = input.occurrenceDate.split('-').map(Number);
    const [hours = 0, minutes = 0] = toHourMinute(input.startTime).split(':').map(Number);
    const closes = new Date(
        Date.UTC(year, month - 1, day, hours, minutes) - input.closesBeforeStartMinutes * 60_000
    );
    const iso = closes.toISOString();
    return { closesDate: iso.slice(0, 10), closesTime: iso.slice(11, 16) };
}

/** Drizzle-backed storage access. */
export function createDrizzleVenueGuestListNotifierPorts(): VenueGuestListNotifierPorts {
    return {
        readContext: async ({ entryId }) => {
            const db = getDb();
            const [row] = await db
                .select({
                    entryId: venueGuestListEntries.id,
                    guestUserId: venueGuestListEntries.userId,
                    guestName: venueGuestListEntries.displayName,
                    partySize: venueGuestListEntries.partySize,
                    shortCode: venueGuestListEntries.shortCode,
                    occurrenceDate: venueGuestListEntries.occurrenceDate,
                    closesBeforeStartMinutes: venueEventGuestLists.closesBeforeStartMinutes,
                    startTime: venueEvents.startTime,
                    eventTitle: venueEvents.title,
                    venueName: venues.name,
                    ownerUserId: venues.ownerId
                })
                .from(venueGuestListEntries)
                .innerJoin(
                    venueEventGuestLists,
                    eq(venueEventGuestLists.id, venueGuestListEntries.guestListId)
                )
                .innerJoin(venueEvents, eq(venueEvents.id, venueEventGuestLists.eventId))
                .innerJoin(venues, eq(venues.id, venueEvents.venueId))
                .where(eq(venueGuestListEntries.id, entryId))
                .limit(1);
            if (!row) return null;
            const emailOf = async (userId: string): Promise<string | null> => {
                const [user] = await db
                    .select({ email: users.email })
                    .from(users)
                    .where(eq(users.id, userId))
                    .limit(1);
                return user?.email ?? null;
            };
            const [guestEmail, ownerEmail] = await Promise.all([
                emailOf(row.guestUserId),
                emailOf(row.ownerUserId)
            ]);
            return {
                ...row,
                startTime: toHourMinute(row.startTime),
                guestEmail,
                ownerEmail
            };
        },
        readLocale: ({ email }) =>
            partnerApplicationModel.readAccountLocaleByEmail({ tx: getDb(), email }),
        enqueue: async (mail) => {
            await emailOutboxModel.enqueue({
                recipientUserId: mail.recipientUserId,
                recipientEmail: mail.recipientEmail,
                template: mail.template,
                payload: { ...mail.payload },
                dedupKey: mail.dedupKey
            });
        }
    };
}

/**
 * Builds the notifier the API installs at startup.
 *
 * @param ports - Storage access (defaults to Drizzle and the outbox model)
 * @returns A notifier whose methods never reject
 */
export function createVenueGuestListNotifier(
    ports: VenueGuestListNotifierPorts = createDrizzleVenueGuestListNotifierPorts()
): VenueGuestListNotifier {
    const send = async (input: {
        readonly entryId: string;
        readonly kind: 'confirmed' | 'cancelledByVenue' | 'cancelledByGuest';
    }): Promise<void> => {
        const { entryId, kind } = input;
        try {
            const context = await ports.readContext({ entryId });
            if (!context) {
                apiLogger.warn({ entryId, kind }, 'Guest list mail skipped: entry not found');
                return;
            }
            const toOwner = kind === 'cancelledByGuest';
            const recipientEmail = toOwner ? context.ownerEmail : context.guestEmail;
            const recipientUserId = toOwner ? context.ownerUserId : context.guestUserId;
            if (!recipientEmail) {
                apiLogger.warn(
                    { entryId, kind },
                    'Guest list mail skipped: recipient has no email'
                );
                return;
            }
            const template =
                kind === 'confirmed'
                    ? VENUE_GUEST_LIST_CONFIRMED_TEMPLATE
                    : kind === 'cancelledByVenue'
                      ? VENUE_GUEST_LIST_CANCELLED_BY_VENUE_TEMPLATE
                      : VENUE_GUEST_LIST_CANCELLED_BY_GUEST_TEMPLATE;
            const locale = await ports.readLocale({ email: recipientEmail });
            const shared = {
                entryId,
                locale,
                eventTitle: context.eventTitle,
                venueName: context.venueName,
                occurrenceDate: context.occurrenceDate,
                startTime: context.startTime
            };
            const payload =
                kind === 'confirmed'
                    ? {
                          ...shared,
                          ...computeGuestListClosing(context),
                          partySize: context.partySize,
                          shortCode: context.shortCode
                      }
                    : kind === 'cancelledByVenue'
                      ? shared
                      : {
                            ...shared,
                            guestName: context.guestName,
                            partySize: context.partySize
                        };
            await ports.enqueue({
                recipientUserId,
                recipientEmail,
                template,
                payload,
                dedupKey: buildEmailDedupKey({
                    recipient: recipientUserId,
                    template,
                    occurrence: buildEventOccurrence({ eventId: entryId })
                })
            });
        } catch (error) {
            apiLogger.error(
                { entryId, kind, error: error instanceof Error ? error.message : String(error) },
                'Guest list mail could not be enqueued'
            );
        }
    };
    return {
        confirmed: ({ entryId }) => send({ entryId, kind: 'confirmed' }),
        cancelledByVenue: ({ entryId }) => send({ entryId, kind: 'cancelledByVenue' }),
        cancelledByGuest: ({ entryId }) => send({ entryId, kind: 'cancelledByGuest' })
    };
}
