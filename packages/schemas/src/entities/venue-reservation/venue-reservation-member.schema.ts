import { z } from 'zod';
import { BaseAuditFields } from '../../common/audit.schema.js';
import { UserIdSchema } from '../../common/id.schema.js';
import { VenueReservationMemberStatusEnumSchema } from '../../enums/venue-reservation-member-status.schema.js';
import {
    VENUE_RESERVATION_GROUP_NAME_MAX,
    VENUE_RESERVATION_MEMBER_NAME_MAX
} from './venue-reservation.constants.js';
import {
    VenueReservationDateSchema,
    VenueReservationTimeSchema
} from './venue-reservation.schema.js';

/**
 * @file venue-reservation-member.schema.ts
 * @description Members of a named group reservation (HOS-2277) and what each
 * reader gets to see of them.
 *
 * A member has NO pass of their own (owner decision D3): the row only says "this
 * account confirmed it is going". `displayName` is a copy of the profile name taken
 * at join time. It is PII and the retention cron blanks it with the reservation.
 */

/** `venue_reservation_member` row. It mirrors the table. */
export const VenueReservationMemberSchema = z.object({
    id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }),
    reservationId: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }),
    userId: UserIdSchema,
    /** PII copy of the profile name. `null` only once anonymized. */
    displayName: z.string().max(VENUE_RESERVATION_MEMBER_NAME_MAX).nullable(),
    status: VenueReservationMemberStatusEnumSchema,
    joinedAt: z.coerce.date(),
    leftAt: z.coerce.date().nullable(),
    anonymizedAt: z.coerce.date().nullable(),
    ...BaseAuditFields
});

/** Inferred type of {@link VenueReservationMemberSchema}. */
export type VenueReservationMember = z.infer<typeof VenueReservationMemberSchema>;

/**
 * A membership as the MEMBER reads it (`GET /protected/me/venue-group-memberships`).
 * Only the group, the venue and the night: never another member, never the
 * organizer's phone (AC-11).
 */
export const VenueReservationMemberViewSchema = z.object({
    id: z.string().uuid(),
    groupName: z.string().max(VENUE_RESERVATION_GROUP_NAME_MAX),
    venueName: z.string().nullable(),
    venueSlug: z.string().nullable(),
    date: VenueReservationDateSchema,
    time: VenueReservationTimeSchema,
    status: VenueReservationMemberStatusEnumSchema
});

/** Inferred type of {@link VenueReservationMemberViewSchema}. */
export type VenueReservationMemberView = z.infer<typeof VenueReservationMemberViewSchema>;

/** `GET /protected/me/venue-group-memberships` answer. */
export const VenueReservationMemberListOutputSchema = z.object({
    items: z.array(VenueReservationMemberViewSchema)
});

/** Inferred type of {@link VenueReservationMemberListOutputSchema}. */
export type VenueReservationMemberListOutput = z.infer<
    typeof VenueReservationMemberListOutputSchema
>;

/** Answer of join and leave: the membership as the member reads it. */
export const VenueReservationMemberOutputSchema = z.object({
    membership: VenueReservationMemberViewSchema
});

/** Inferred type of {@link VenueReservationMemberOutputSchema}. */
export type VenueReservationMemberOutput = z.infer<typeof VenueReservationMemberOutputSchema>;

/**
 * What the PUBLIC invite link shows (`GET /public/venue-group-invites/{token}`):
 * the group, the venue, the night and whether it is full. No counts, no names.
 */
export const VenueGroupInviteViewSchema = z.object({
    groupName: z.string().max(VENUE_RESERVATION_GROUP_NAME_MAX),
    venueName: z.string().nullable(),
    date: VenueReservationDateSchema,
    time: VenueReservationTimeSchema,
    full: z.boolean()
});

/** Inferred type of {@link VenueGroupInviteViewSchema}. */
export type VenueGroupInviteView = z.infer<typeof VenueGroupInviteViewSchema>;
