/**
 * @file group-view.ts
 * @description Pure view rules of named group reservations (HOS-2277): the shapes the
 * web reads, the label a panel row shows, what Mi cuenta offers to leave or share a
 * group, and the stable API reasons a join can answer.
 *
 * Nothing here touches the network or the clock: every function takes `now`.
 *
 * @module lib/venue-reservations/group-view
 */

import { VENUE_RESERVATION_REASONS } from '@repo/schemas';
import { canGuestCancel, readReservationReason } from './reservation-view';

/** Every status of a membership, as the API writes it. */
export type MembershipStatus =
    | 'CONFIRMED'
    | 'LEFT'
    | 'CANCELLED_BY_VENUE'
    | 'CANCELLED_BY_ORGANIZER';

/** What the public invite link shows: no counts, no names. */
export interface GroupInvite {
    readonly groupName: string;
    readonly venueName: string | null;
    readonly date: string;
    readonly time: string;
    readonly full: boolean;
}

/** A membership as its member reads it. */
export interface GroupMembership {
    readonly id: string;
    readonly groupName: string;
    readonly venueName: string | null;
    readonly venueSlug: string | null;
    readonly date: string;
    readonly time: string;
    readonly status: MembershipStatus;
}

/** The states the join island walks through. */
export type JoinOutcome =
    | 'joined'
    | 'already_member'
    | 'full'
    | 'unavailable'
    | 'needs_sign_in'
    | 'error';

/**
 * Maps a failed join to an outcome. A 401 means "sign in first", a 404 is the single
 * closed/unknown state, and the two 409 reasons are told apart. Anything else is a
 * generic error to retry.
 *
 * @param params.error - The API error of the failed call.
 */
export function joinOutcomeOf({
    error
}: {
    readonly error: {
        readonly status?: number;
        readonly reason?: string;
        readonly details?: unknown;
    };
}): JoinOutcome {
    if (error.status === 401) return 'needs_sign_in';
    if (error.status === 404) return 'unavailable';
    const reason = readReservationReason({ error });
    if (reason === VENUE_RESERVATION_REASONS.GROUP_FULL) return 'full';
    if (reason === VENUE_RESERVATION_REASONS.ALREADY_MEMBER) return 'already_member';
    if (reason === VENUE_RESERVATION_REASONS.GROUP_CLOSED) return 'unavailable';
    return 'error';
}

/**
 * Whether a member may still leave: only a confirmed membership and only until the
 * same 2 hour cutoff a guest cancel has. The API answers `TOO_LATE_TO_CANCEL` when
 * this guess is wrong.
 *
 * @param params.membership - The membership.
 * @param params.now - The current time.
 */
export function canMemberLeave({
    membership,
    now
}: {
    readonly membership: Pick<GroupMembership, 'status' | 'date' | 'time'>;
    readonly now: Date;
}): boolean {
    if (membership.status !== 'CONFIRMED') return false;
    return canGuestCancel({
        reservation: {
            status: 'CONFIRMED',
            reservationDate: membership.date,
            reservationTime: membership.time
        },
        now
    });
}

/**
 * The absolute URL of a group invite, language neutral.
 *
 * @param params.origin - The site origin (`https://hospeda.com.ar`).
 * @param params.token - The invite token.
 */
export function groupInviteUrl({
    origin,
    token
}: {
    readonly origin: string;
    readonly token: string;
}): string {
    return `${origin.replace(/\/$/, '')}/grupo/${encodeURIComponent(token)}/`;
}

/**
 * Whether the organizer's row offers "Compartir link" / "Cerrar link": a group with
 * an open invite token.
 *
 * @param params.group - The organizer's view of the group.
 */
export function hasOpenInvite({
    group
}: {
    readonly group:
        | { readonly inviteToken: string | null; readonly linkClosed: boolean }
        | null
        | undefined;
}): boolean {
    return Boolean(group?.inviteToken && !group.linkClosed);
}

/**
 * Members of a group row as a list of names, skipping anonymized (`null`) ones.
 *
 * @param params.members - The members of the organizer's view.
 */
export function memberNames({
    members
}: {
    readonly members: readonly { readonly displayName: string | null }[];
}): readonly string[] {
    return members.flatMap((member) => (member.displayName ? [member.displayName] : []));
}
