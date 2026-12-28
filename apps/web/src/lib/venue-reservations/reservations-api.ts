/**
 * @file reservations-api.ts
 * @description Typed calls to the venue reservation endpoints (HOS-2275), for
 * the booking island, "Mi cuenta -> Reservas", the venue panel and the capacity
 * form. One place for the paths so no component writes a URL.
 *
 * Every call goes through `apiClient`, which sends the session cookie for the
 * protected tier. Failures come back as `ApiResult` (never thrown) so a caller
 * can branch on `error.status`, `error.code` and the stable `reason`.
 *
 * @module lib/venue-reservations/reservations-api
 */

import { apiClient } from '@/lib/api/client';
import type { ApiResult } from '@/lib/api/types';
import type {
    GuestReservation,
    OwnerAction,
    OwnerReservation,
    ReservationKind
} from './reservation-view';

const PUBLIC_VENUES = '/api/v1/public/venues';
const PROTECTED_VENUES = '/api/v1/protected/venues';
const PROTECTED_BOOKINGS = '/api/v1/protected/venue-reservations';
const PROTECTED_MINE = '/api/v1/protected/me/venue-reservations';

/** The public availability answer: it carries no headcount and no capacity. */
export interface ReservationAvailability {
    readonly date: string;
    readonly available: boolean;
}

/** What a guest sends to ask for a reservation. */
export interface ReservationRequestInput {
    readonly venueId: string;
    readonly kind: ReservationKind;
    readonly date: string;
    readonly time: string;
    readonly partySize: number;
    readonly phone: string;
    readonly note?: string;
    /** HOS-2277: makes the booking a named group (needs `partySize >= 2`). */
    readonly groupName?: string;
    /** HOS-2278: an optional notice to the venue that it is a birthday. */
    readonly isBirthday?: boolean;
}

/** The owner's capacity configuration. */
export interface ReservationSettings {
    readonly venueId: string;
    readonly totalCapacity: number;
    readonly isEnabled: boolean;
    /** HOS-2277: the venue accepts named groups. */
    readonly allowsGroups?: boolean;
}

/** One service day of the venue panel. */
export interface ReservationDay {
    readonly date: string;
    readonly pendingCount: number;
    /** Pending requests per date from today on, soonest first. */
    readonly pendingByDate: readonly { readonly date: string; readonly count: number }[];
    readonly items: readonly OwnerReservation[];
}

/**
 * Asks whether a party of `partySize` fits on `date`.
 *
 * @param params.venueId - The venue id.
 * @param params.date - Service date `YYYY-MM-DD`.
 * @param params.partySize - Number of people.
 */
export function fetchReservationAvailability({
    venueId,
    date,
    partySize
}: {
    readonly venueId: string;
    readonly date: string;
    readonly partySize: number;
}): Promise<ApiResult<ReservationAvailability>> {
    return apiClient.get<ReservationAvailability>({
        path: `${PUBLIC_VENUES}/${venueId}/reservation-availability`,
        params: { date, partySize }
    });
}

/** Sends a reservation request (`POST /protected/venue-reservations`). */
export function requestReservation({
    input
}: {
    readonly input: ReservationRequestInput;
}): Promise<ApiResult<{ readonly reservation: GuestReservation }>> {
    return apiClient.postProtected({ path: PROTECTED_BOOKINGS, body: input });
}

/** Lists the signed-in guest's own reservations. */
export function listMyReservations({
    cookieHeader
}: {
    readonly cookieHeader?: string;
} = {}): Promise<ApiResult<{ readonly items: readonly GuestReservation[] }>> {
    return apiClient.getProtected({ path: PROTECTED_MINE, cookieHeader });
}

/** Cancels one of the guest's own reservations. */
export function cancelMyReservation({
    id
}: {
    readonly id: string;
}): Promise<ApiResult<{ readonly reservation: GuestReservation }>> {
    return apiClient.postProtected({ path: `${PROTECTED_MINE}/${id}/cancel`, body: {} });
}

/** Reads the owner's capacity configuration (`settings` is `null` until it is set). */
export function getReservationSettings({
    venueId
}: {
    readonly venueId: string;
}): Promise<ApiResult<{ readonly settings: ReservationSettings | null }>> {
    return apiClient.getProtected({ path: `${PROTECTED_VENUES}/${venueId}/reservation-settings` });
}

/** Saves the owner's capacity configuration. */
export function putReservationSettings({
    venueId,
    totalCapacity,
    isEnabled,
    allowsGroups
}: {
    readonly venueId: string;
    readonly totalCapacity: number;
    readonly isEnabled: boolean;
    readonly allowsGroups?: boolean;
}): Promise<ApiResult<{ readonly settings: ReservationSettings | null }>> {
    return apiClient.put({
        path: `${PROTECTED_VENUES}/${venueId}/reservation-settings`,
        body:
            allowsGroups === undefined
                ? { totalCapacity, isEnabled }
                : { totalCapacity, isEnabled, allowsGroups }
    });
}

/** Lists one service day of the venue's reservations. */
export function listReservationDay({
    venueId,
    date,
    cookieHeader
}: {
    readonly venueId: string;
    readonly date: string;
    /** Session cookie, for a server-side read. */
    readonly cookieHeader?: string;
}): Promise<ApiResult<ReservationDay>> {
    return apiClient.getProtected({
        path: `${PROTECTED_VENUES}/${venueId}/reservations`,
        params: { date },
        cookieHeader
    });
}

/**
 * Applies an owner action to one reservation.
 *
 * @param params.action - Accept, reject, cancel, check-in or no-show.
 * @param params.note - Optional reason; only `reject` and `cancel` send one.
 */
export function applyOwnerAction({
    venueId,
    reservationId,
    action,
    note
}: {
    readonly venueId: string;
    readonly reservationId: string;
    readonly action: OwnerAction;
    readonly note?: string;
}): Promise<ApiResult<{ readonly reservation: OwnerReservation }>> {
    return apiClient.postProtected({
        path: `${PROTECTED_VENUES}/${venueId}/reservations/${reservationId}/${action}`,
        body: note ? { note } : {}
    });
}
