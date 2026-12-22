/**
 * venue-group.service.ts
 *
 * The invite link of a named group reservation (HOS-2277): reading it, joining,
 * leaving, closing it and listing the groups an account joined.
 *
 * ## Rules worth knowing
 *
 * - **One 404 for everything that is not joinable.** An unknown token, a closed
 *   link, a reservation that is not CONFIRMED and a service date already past all
 *   answer the same `NOT_FOUND`, so a token cannot be probed for what it was.
 * - **The plan is never read here.** After a downgrade a group already confirmed
 *   keeps working (AC-14): `join`, `leave` and `closeLink` check the ROW state,
 *   not the owner's entitlement. Only NEW groups are gated, in `request`.
 * - **Concurrency.** `join` runs in ONE transaction that locks the reservation
 *   row (`SELECT ... FOR UPDATE`), counts the CONFIRMED members under the lock
 *   and inserts, so 20 simultaneous joins to a group of 6 leave exactly 5. The
 *   organizer counts inside `partySize`, hence `partySize - 1` seats.
 * - **Privacy (AC-11).** Every result carries display names and ids of the
 *   CALLER's own rows only: never another member's account, email or phone.
 *
 * @module venue-reservation/group-service
 */

import {
    type DrizzleClient,
    VenueModel,
    VenueReservationMemberModel,
    VenueReservationModel,
    withTransaction
} from '@repo/db';
import {
    type OpeningHours,
    ServiceErrorCode,
    VENUE_RESERVATION_MEMBER_NAME_MAX,
    VENUE_RESERVATION_REASONS,
    type VenueGroupInviteView,
    type VenueReservation,
    VenueReservationMemberStatusEnum,
    type VenueReservationMemberView,
    VenueReservationStatusEnum
} from '@repo/schemas';
import type { Actor, ServiceOutput } from '../../types';
import { ServiceError } from '../../types';
import { liveParentOrNull } from '../../utils/live-parent';
import { canGuestStillCancel, resolveArrival, toBuenosAiresDate } from './time';
import { toReservationClock } from './venue-reservation.projections';
import type { VenueReservationVenueRef } from './venue-reservation.types';
import { isInviteTokenShape, memberCapacityOf } from './venue-reservation-extras';
import { refuse, toErrorOutput } from './venue-reservation-shared';

/** Collaborators of {@link VenueGroupService}; every one is replaceable in tests. */
export interface VenueGroupServiceDeps {
    readonly reservationModel?: VenueReservationModel;
    readonly memberModel?: VenueReservationMemberModel;
    readonly venueModel?: VenueModel;
    /** Runs `fn` inside one DB transaction. Defaults to `withTransaction`. */
    readonly runInTransaction?: <T>(fn: (tx: DrizzleClient) => Promise<T>) => Promise<T>;
    /** The clock. Defaults to `new Date()`. */
    readonly now?: () => Date;
}

/** What `join` returns: the member's own row and what the notifier needs. */
export interface VenueGroupJoinResult {
    /** The new membership, as the member reads it. */
    readonly membership: VenueReservationMemberView;
    /** The organizer to notify ("X confirmed"). Never serialized to a client. */
    readonly organizerId: string;
    /** The member's display name, for the organizer's email. */
    readonly memberName: string | null;
    readonly venue: VenueReservationVenueRef;
}

/** What `closeLink` returns. */
export interface VenueGroupCloseLinkResult {
    readonly reservationId: string;
    readonly closedAt: Date;
}

/** Generic 404 of every invite lookup that fails. */
function inviteNotFound(): never {
    throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Invite not found');
}

/**
 * Group invite service. Every method returns a `ServiceOutput`: a refusal is a
 * value with a code and, for business rules, a stable `details.reason`.
 */
export class VenueGroupService {
    private readonly reservations: VenueReservationModel;
    private readonly members: VenueReservationMemberModel;
    private readonly venues: VenueModel;
    private readonly runInTransaction: <T>(fn: (tx: DrizzleClient) => Promise<T>) => Promise<T>;
    private readonly now: () => Date;

    constructor(deps: VenueGroupServiceDeps = {}) {
        this.reservations = deps.reservationModel ?? new VenueReservationModel();
        this.members = deps.memberModel ?? new VenueReservationMemberModel();
        this.venues = deps.venueModel ?? new VenueModel();
        this.runInTransaction = deps.runInTransaction ?? ((fn) => withTransaction(fn));
        this.now = deps.now ?? (() => new Date());
    }

    /**
     * Reads an invite (public). Carries the group name, the venue's name, the date
     * and time, and whether the group is full: no counts, no names.
     *
     * @param params.token - The 32-hex invite token.
     * @returns The invite, or `NOT_FOUND` for anything not joinable.
     */
    async getInvite({
        token
    }: {
        readonly token: string;
    }): Promise<ServiceOutput<VenueGroupInviteView>> {
        try {
            const row = await this.findJoinable({ token, reportClosed: true });
            const venue = await this.loadVenue({ venueId: row.venueId });
            const taken = await this.members.countConfirmed({ reservationId: row.id });
            return {
                data: {
                    groupName: row.groupName as string,
                    venueName: venue.name,
                    date: row.reservationDate,
                    time: toReservationClock({ value: row.reservationTime }),
                    full: taken >= memberCapacityOf({ partySize: row.partySize })
                }
            };
        } catch (err) {
            return toErrorOutput(err, 'Failed to read the invite');
        }
    }

    /**
     * Joins a group through its invite link. The checks are made again on the
     * row LOCKED by this transaction, so a link closed or a group filled a moment
     * ago is judged on its current state.
     *
     * @param params.actor - The joiner; must have a verified email.
     * @param params.token - The 32-hex invite token.
     * @returns The membership; `GROUP_FULL` / `ALREADY_MEMBER` (409) or a 404.
     */
    async join({
        actor,
        token
    }: {
        readonly actor: Actor;
        readonly token: string;
    }): Promise<ServiceOutput<VenueGroupJoinResult>> {
        try {
            if (actor.emailVerified !== true) {
                throw new ServiceError(
                    ServiceErrorCode.EMAIL_NOT_VERIFIED,
                    'A verified email is required to join a group'
                );
            }
            const candidate = await this.findJoinable({ token });
            const venue = await this.loadVenue({ venueId: candidate.venueId });
            const displayName =
                actor.name?.trim().slice(0, VENUE_RESERVATION_MEMBER_NAME_MAX) || null;
            const now = this.now();

            const member = await this.runInTransaction(async (tx) => {
                // The lock: concurrent joins to this group queue here.
                const locked = await this.reservations.lockReservationRow({
                    id: candidate.id,
                    tx
                });
                const group = this.joinableRow({ row: locked, token, now });
                if (group.userId === actor.id) {
                    refuse(
                        ServiceErrorCode.ALREADY_EXISTS,
                        VENUE_RESERVATION_REASONS.ALREADY_MEMBER,
                        'You already organize this group'
                    );
                }
                const existing = await this.members.findActiveByUserAndReservation({
                    reservationId: group.id,
                    userId: actor.id,
                    tx
                });
                if (existing) {
                    refuse(
                        ServiceErrorCode.ALREADY_EXISTS,
                        VENUE_RESERVATION_REASONS.ALREADY_MEMBER,
                        'You already confirmed for this group'
                    );
                }
                // Read AFTER the lock: this is the number the insert is judged on.
                const taken = await this.members.countConfirmed({
                    reservationId: group.id,
                    tx
                });
                if (taken >= memberCapacityOf({ partySize: group.partySize })) {
                    refuse(
                        ServiceErrorCode.ALREADY_EXISTS,
                        VENUE_RESERVATION_REASONS.GROUP_FULL,
                        'The group is full'
                    );
                }
                const created = await this.members.create(
                    {
                        reservationId: group.id,
                        userId: actor.id,
                        displayName,
                        status: VenueReservationMemberStatusEnum.CONFIRMED,
                        joinedAt: now,
                        createdById: actor.id,
                        updatedById: actor.id
                    },
                    tx
                );
                return { created, row: group };
            });

            return {
                data: {
                    membership: this.toMembershipView({
                        id: member.created.id,
                        status: member.created.status,
                        row: member.row,
                        venue
                    }),
                    organizerId: member.row.userId,
                    memberName: displayName,
                    venue: {
                        id: venue.id,
                        name: venue.name,
                        slug: venue.slug,
                        ownerId: venue.ownerId
                    }
                }
            };
        } catch (err) {
            return toErrorOutput(err, 'Failed to join the group');
        }
    }

    /**
     * Leaves a group (member), up to 2 hours before the arrival. Authorizes by
     * ROW: a membership that is not the caller's, unknown, or already over answers
     * `NOT_FOUND`. The owner's plan is not consulted (AC-14).
     *
     * @param params.actor - The member.
     * @param params.membershipId - The membership to leave.
     */
    async leave({
        actor,
        membershipId
    }: {
        readonly actor: Actor;
        readonly membershipId: string;
    }): Promise<ServiceOutput<VenueReservationMemberView>> {
        try {
            const member = await this.members.findById(membershipId);
            if (
                !member ||
                member.deletedAt ||
                member.userId !== actor.id ||
                member.status !== VenueReservationMemberStatusEnum.CONFIRMED
            ) {
                throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Membership not found');
            }
            const row = await this.reservations.findById(member.reservationId);
            if (!row || row.deletedAt) {
                throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Membership not found');
            }
            const venue = await this.loadVenue({ venueId: row.venueId });
            const now = this.now();
            const arrival = this.arrivalOf({
                row,
                openingHours: (venue.openingHours ?? null) as OpeningHours | null
            });
            if (!canGuestStillCancel({ now, arrival })) {
                refuse(
                    ServiceErrorCode.ALREADY_EXISTS,
                    VENUE_RESERVATION_REASONS.TOO_LATE_TO_CANCEL,
                    'It is too late to leave this group'
                );
            }
            const left = await this.members.updateStatus({
                id: member.id,
                to: VenueReservationMemberStatusEnum.LEFT,
                now
            });
            if (!left) {
                throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Membership not found');
            }
            return {
                data: this.toMembershipView({ id: left.id, status: left.status, row, venue })
            };
        } catch (err) {
            return toErrorOutput(err, 'Failed to leave the group');
        }
    }

    /**
     * Closes the invite link (organizer only). Idempotent: closing a closed link
     * keeps the first instant. The reservation and its members are untouched.
     * The row must be the caller's own group reservation with a link issued;
     * anything else answers `NOT_FOUND`.
     *
     * @param params.actor - The organizer.
     * @param params.reservationId - The group reservation.
     */
    async closeLink({
        actor,
        reservationId
    }: {
        readonly actor: Actor;
        readonly reservationId: string;
    }): Promise<ServiceOutput<VenueGroupCloseLinkResult>> {
        try {
            const row = await this.reservations.findById(reservationId);
            if (
                !row ||
                row.deletedAt ||
                row.userId !== actor.id ||
                !row.groupName ||
                !row.groupInviteToken
            ) {
                throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Reservation not found');
            }
            if (row.groupInviteClosedAt) {
                return { data: { reservationId: row.id, closedAt: row.groupInviteClosedAt } };
            }
            const closedAt = this.now();
            await this.reservations.update(
                { id: row.id },
                { groupInviteClosedAt: closedAt, updatedById: actor.id, updatedAt: closedAt }
            );
            return { data: { reservationId: row.id, closedAt } };
        } catch (err) {
            return toErrorOutput(err, 'Failed to close the invite link');
        }
    }

    /**
     * Lists the caller's own memberships, newest service date first. Each item is
     * `{ id, groupName, venueName, venueSlug, date, time, status }` and nothing
     * else: no other member and no organizer contact (AC-11).
     *
     * @param params.actor - The member.
     */
    async listMyMemberships({
        actor
    }: {
        readonly actor: Actor;
    }): Promise<ServiceOutput<{ readonly items: readonly VenueReservationMemberView[] }>> {
        try {
            const rows = await this.members.listByUser({ userId: actor.id });
            return {
                data: {
                    items: rows.flatMap((row) =>
                        row.groupName === null
                            ? []
                            : [
                                  {
                                      id: row.id,
                                      groupName: row.groupName,
                                      venueName: row.venueName,
                                      venueSlug: row.venueSlug,
                                      date: row.reservationDate,
                                      time: toReservationClock({ value: row.reservationTime }),
                                      status: row.status
                                  }
                              ]
                    )
                }
            };
        } catch (err) {
            return toErrorOutput(err, 'Failed to list memberships');
        }
    }

    // ------------------------------------------------------------------
    // Internals
    // ------------------------------------------------------------------

    /** Finds the reservation behind a token, or throws the uniform 404. */
    private async findJoinable({
        token,
        reportClosed = false
    }: {
        readonly token: string;
        /** The public read tells a link the organizer closed (`410`); the join never does. */
        readonly reportClosed?: boolean;
    }): Promise<VenueReservation> {
        if (!isInviteTokenShape({ value: token })) inviteNotFound();
        const row = await this.reservations.findByInviteToken({ token });
        // The token is a 128-bit secret: whoever holds it already knows the link existed, so
        // saying "closed" leaks nothing. Every other reason stays the uniform 404.
        if (
            reportClosed &&
            row &&
            !row.deletedAt &&
            row.groupName &&
            row.groupInviteToken === token &&
            row.groupInviteClosedAt
        ) {
            refuse(
                ServiceErrorCode.GONE,
                VENUE_RESERVATION_REASONS.GROUP_CLOSED,
                'The invite link was closed by the organizer'
            );
        }
        return this.joinableRow({ row, token, now: this.now() });
    }

    /** Returns `row`, or throws the uniform 404 unless it is a CONFIRMED, open, not-yet-past group. */
    private joinableRow({
        row,
        token,
        now
    }: {
        readonly row: VenueReservation | null;
        readonly token: string;
        readonly now: Date;
    }): VenueReservation {
        if (
            !row ||
            row.deletedAt ||
            !row.groupName ||
            row.groupInviteToken !== token ||
            row.groupInviteClosedAt ||
            row.status !== VenueReservationStatusEnum.CONFIRMED ||
            row.reservationDate < toBuenosAiresDate({ instant: now })
        ) {
            inviteNotFound();
        }
        return row;
    }

    /** Loads the live venue of a reservation or throws the uniform 404. */
    private async loadVenue({ venueId }: { readonly venueId: string }) {
        const venue = liveParentOrNull({ entity: await this.venues.findById(venueId) });
        if (!venue) inviteNotFound();
        return venue;
    }

    private arrivalOf({
        row,
        openingHours
    }: {
        readonly row: VenueReservation;
        readonly openingHours: OpeningHours | null;
    }): Date {
        const time = toReservationClock({ value: row.reservationTime });
        const resolved = resolveArrival({
            reservationDate: row.reservationDate,
            reservationTime: time,
            openingHours
        });
        if (resolved.ok) return resolved.arrival;
        return (
            resolveArrival({ reservationDate: row.reservationDate, reservationTime: time }) as {
                arrival: Date;
            }
        ).arrival;
    }

    private toMembershipView({
        id,
        status,
        row,
        venue
    }: {
        readonly id: string;
        readonly status: VenueReservationMemberView['status'];
        readonly row: VenueReservation;
        readonly venue: { readonly name: string; readonly slug: string };
    }): VenueReservationMemberView {
        return {
            id,
            groupName: row.groupName as string,
            venueName: venue.name,
            venueSlug: venue.slug,
            date: row.reservationDate,
            time: toReservationClock({ value: row.reservationTime }),
            status
        };
    }
}
