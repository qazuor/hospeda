/**
 * Zod schemas of the venue guest list (HOS-2274): configuration, entries, the
 * public status, the owner's rows and the CSV row.
 *
 * Privacy rule baked into the shapes: the venue-facing row
 * ({@link VenueGuestListRowSchema}) has NO `userId` and NO email, and the public
 * status ({@link VenueGuestListPublicStatusSchema}) has NO counts.
 *
 * @module entities/venue-guest-list/venue-guest-list.schema
 */
import { z } from 'zod';
import {
    VENUE_GUEST_LIST_CAPACITY_CEILING,
    VENUE_GUEST_LIST_DEFAULT_MAX_COMPANIONS,
    VENUE_GUEST_LIST_DISPLAY_NAME_MAX,
    VENUE_GUEST_LIST_MAX_CLOSE_OFFSET_MINUTES,
    VENUE_GUEST_LIST_MAX_COMPANIONS_CEILING
} from './venue-guest-list.constants.js';
import {
    VenueGuestEntryStatusSchema,
    VenueGuestListMarkActionSchema
} from './venue-guest-list.enum.js';

const IdSchema = z.string().uuid({ message: 'zodError.common.id.invalidUuid' });

/** Calendar day `YYYY-MM-DD` (a plain string: never an instant, see `VenueEventDateSchema`). */
export const VenueGuestListDateSchema = z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, { message: 'zodError.venue.eventDate.invalid' });

/** People the list holds for one date. `2147483647` means no cap. */
export const VenueGuestListCapacitySchema = z
    .number()
    .int({ message: 'zodError.venue.guestList.capacity.int' })
    .min(1, { message: 'zodError.venue.guestList.capacity.range' })
    .max(VENUE_GUEST_LIST_CAPACITY_CEILING, { message: 'zodError.venue.guestList.capacity.range' });

/** Minutes before the occurrence start at which the list closes. */
export const VenueGuestListClosesBeforeSchema = z
    .number()
    .int({ message: 'zodError.venue.guestList.closesBefore.int' })
    .min(0, { message: 'zodError.venue.guestList.closesBefore.range' })
    .max(VENUE_GUEST_LIST_MAX_CLOSE_OFFSET_MINUTES, {
        message: 'zodError.venue.guestList.closesBefore.range'
    });

/** Companions one guest may add (0 to 10). */
export const VenueGuestListMaxCompanionsSchema = z
    .number()
    .int({ message: 'zodError.venue.guestList.maxCompanions.int' })
    .min(0, { message: 'zodError.venue.guestList.maxCompanions.range' })
    .max(VENUE_GUEST_LIST_MAX_COMPANIONS_CEILING, {
        message: 'zodError.venue.guestList.maxCompanions.range'
    });

// ----------------------------------------------------------------------------
// Configuration
// ----------------------------------------------------------------------------

/** Body of `PUT .../events/:eventId/guest-list`: create or update the list. */
export const VenueGuestListConfigInputSchema = z.object({
    /** Capacity in PEOPLE, per date. Compared with `max_venue_guest_list_size` by the gate. */
    capacity: VenueGuestListCapacitySchema,
    /** Minutes before the start at which the list closes (`0` = at the start). */
    closesBeforeStartMinutes: VenueGuestListClosesBeforeSchema.default(0),
    /** Companions per entry, 0 to 10. */
    maxCompanions: VenueGuestListMaxCompanionsSchema.default(
        VENUE_GUEST_LIST_DEFAULT_MAX_COMPANIONS
    ),
    /** `false` closes the list before its hour. */
    isOpen: z.boolean().default(true)
});
/** Input of the configure operation. */
export type VenueGuestListConfigInput = z.infer<typeof VenueGuestListConfigInputSchema>;

/** One `venue_event_guest_list` row as returned to its owner. */
export const VenueGuestListConfigSchema = z.object({
    id: IdSchema,
    eventId: IdSchema,
    isOpen: z.boolean(),
    capacity: VenueGuestListCapacitySchema,
    closesBeforeStartMinutes: VenueGuestListClosesBeforeSchema,
    maxCompanions: VenueGuestListMaxCompanionsSchema,
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date()
});
/** A guest list configuration. */
export type VenueGuestListConfig = z.infer<typeof VenueGuestListConfigSchema>;

// ----------------------------------------------------------------------------
// Entries
// ----------------------------------------------------------------------------

/** One `venue_guest_list_entry` row, as stored. */
export const VenueGuestListEntrySchema = z.object({
    id: IdSchema,
    guestListId: IdSchema,
    occurrenceDate: VenueGuestListDateSchema,
    userId: IdSchema,
    displayName: z.string().min(1).max(VENUE_GUEST_LIST_DISPLAY_NAME_MAX),
    /** 1 plus the companions. Capacity counts these. */
    partySize: z
        .number()
        .int()
        .min(1)
        .max(VENUE_GUEST_LIST_MAX_COMPANIONS_CEILING + 1),
    status: VenueGuestEntryStatusSchema,
    /** Short readable code shown at the door until the QR (HOS-2276). */
    shortCode: z.string().min(1).max(8),
    checkedInAt: z.coerce.date().nullable(),
    cancelledAt: z.coerce.date().nullable(),
    anonymizedAt: z.coerce.date().nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date()
});
/** A stored guest-list entry. */
export type VenueGuestListEntry = z.infer<typeof VenueGuestListEntrySchema>;

/** Body of `POST /protected/guest-list-entries`. The name comes from the profile. */
export const VenueGuestListRegisterInputSchema = z.object({
    eventId: IdSchema,
    date: VenueGuestListDateSchema,
    /** Extra people, 0 to the list's `maxCompanions` (the service checks the list's value). */
    companions: z
        .number()
        .int({ message: 'zodError.venue.guestList.companions.int' })
        .min(0, { message: 'zodError.venue.guestList.companions.range' })
        .max(VENUE_GUEST_LIST_MAX_COMPANIONS_CEILING, {
            message: 'zodError.venue.guestList.companions.range'
        })
        .default(0)
});
/** Input of the register operation. */
export type VenueGuestListRegisterInput = z.infer<typeof VenueGuestListRegisterInputSchema>;

/** Body of `PATCH /protected/venues/:id/guest-list-entries/:entryId`. */
export const VenueGuestListMarkInputSchema = z.object({
    action: VenueGuestListMarkActionSchema
});
/** Input of the mark operation. */
export type VenueGuestListMarkInput = z.infer<typeof VenueGuestListMarkInputSchema>;

/** Query of the date-scoped reads (`?date=`). */
export const VenueGuestListDateQuerySchema = z.object({ date: VenueGuestListDateSchema });
/** Date-scoped read query. */
export type VenueGuestListDateQuery = z.infer<typeof VenueGuestListDateQuerySchema>;

/** Path params of the owner routes scoped to one event. */
export const VenueGuestListEventParamsSchema = z.object({ id: IdSchema, eventId: IdSchema });
/** Path params of the owner routes scoped to one entry. */
export const VenueGuestListEntryParamsSchema = z.object({ id: IdSchema, entryId: IdSchema });
/** Path param of the tourist cancel route. */
export const VenueGuestListMyEntryParamsSchema = z.object({ id: IdSchema });

// ----------------------------------------------------------------------------
// Reads
// ----------------------------------------------------------------------------

/**
 * One row of the owner's table. By design carries no `userId`, no email and no
 * phone: the venue sees the display name and the party only.
 */
export const VenueGuestListRowSchema = z.object({
    id: IdSchema,
    displayName: z.string(),
    partySize: z.number().int().min(1),
    status: VenueGuestEntryStatusSchema,
    shortCode: z.string(),
    /** When the guest signed up. */
    registeredAt: z.coerce.date(),
    checkedInAt: z.coerce.date().nullable()
});
/** A row of the venue's guest table. */
export type VenueGuestListRow = z.infer<typeof VenueGuestListRowSchema>;

/** Response of the owner list read for one date. */
export const VenueGuestListViewSchema = z.object({
    config: VenueGuestListConfigSchema,
    date: VenueGuestListDateSchema,
    rows: z.array(VenueGuestListRowSchema),
    /** Venue-internal counter of manual no-show marks (no automatic consequence). */
    noShowCount: z.number().int().min(0)
});
/** The owner's view of one date of a list. */
export type VenueGuestListView = z.infer<typeof VenueGuestListViewSchema>;

/**
 * Public answer of `GET /public/.../guest-list-status`. No counts on purpose:
 * `full` is a boolean and nothing reveals how many people are in.
 */
export const VenueGuestListPublicStatusSchema = z.object({
    open: z.boolean(),
    full: z.boolean(),
    /** When the list closes for that date (ISO instant), `null` when there is no list. */
    closesAt: z.string().datetime({ offset: true }).nullable(),
    /** Companions a guest may add; lets the island size its input without a second call. */
    maxCompanions: z.number().int().min(0).max(VENUE_GUEST_LIST_MAX_COMPANIONS_CEILING)
});
/** Public status of a list for one date. */
export type VenueGuestListPublicStatus = z.infer<typeof VenueGuestListPublicStatusSchema>;

/** One of the signed-in user's entries, with the event data "Mi cuenta" renders. */
export const VenueGuestListMyEntrySchema = z.object({
    id: IdSchema,
    status: VenueGuestEntryStatusSchema,
    occurrenceDate: VenueGuestListDateSchema,
    partySize: z.number().int().min(1),
    shortCode: z.string(),
    /** Whether the guest can still cancel (more than the cutoff before the start). */
    canCancel: z.boolean(),
    eventId: IdSchema,
    eventTitle: z.string(),
    /** Local start time `HH:MM`. */
    startTime: z.string(),
    venueId: IdSchema,
    venueName: z.string(),
    venueSlug: z.string()
});
/** An entry of the signed-in user, enriched for display. */
export type VenueGuestListMyEntry = z.infer<typeof VenueGuestListMyEntrySchema>;

/** One CSV line: the only columns an export may carry. */
export const VenueGuestListCsvRowSchema = z.object({
    name: z.string(),
    party_size: z.number().int().min(1),
    status: VenueGuestEntryStatusSchema,
    registered_at: z.string()
});
/** A CSV export row. */
export type VenueGuestListCsvRow = z.infer<typeof VenueGuestListCsvRowSchema>;
