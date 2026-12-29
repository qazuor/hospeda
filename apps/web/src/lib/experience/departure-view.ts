/**
 * @file departure-view.ts
 * @description Pure view rules of experience departures with capacity
 * (HOS-1040): full and all-full states, past-departure gating, the yearly
 * season, the request form validation and the owner's edit diff.
 *
 * Nothing here touches the network or the clock: every function takes `now`.
 * The API stays the authority for every rule.
 *
 * @module lib/experience/departure-view
 */

import {
    EXPERIENCE_RESERVATION_REASONS,
    type ExperienceDeparturePatch,
    type ExperienceReservationStatus,
    normalizeVenueReservationPhone,
    VENUE_RESERVATION_PARTY_SIZE_MAX,
    VENUE_RESERVATION_PARTY_SIZE_MIN
} from '@repo/schemas';
import type { StatusTone } from '@/components/account/ui/status-tone';
import {
    areAllDeparturesFull,
    argentinaMonthDay,
    hasDepartureStarted,
    isDepartureFull,
    isInSeason
} from './departure-state';

const REASON_VALUES: readonly string[] = Object.values(EXPERIENCE_RESERVATION_REASONS);

export {
    areAllDeparturesFull,
    argentinaMonthDay,
    hasDepartureStarted,
    isDepartureFull,
    isInSeason
};

/** Longest span a weekly repetition may cover. */
export const REPEAT_MAX_WEEKS = 52;

/** Writes a season bound (`MM-DD`) as «1 de diciembre» in the locale. */
export function formatSeasonDay({
    value,
    locale
}: {
    readonly value: string;
    readonly locale: string;
}): string {
    const [month, day] = value.split('-').map(Number);
    return new Intl.DateTimeFormat(locale, {
        day: 'numeric',
        month: 'long',
        timeZone: 'UTC'
    }).format(new Date(Date.UTC(2000, (month ?? 1) - 1, day ?? 1)));
}

/** Why a request form cannot be sent yet. */
export type ReservationFormError = 'partySize' | 'name' | 'phone';

/**
 * Validates the traveller's request before it travels.
 *
 * @returns The first problem, or the normalized values to send.
 */
export function validateReservationForm({
    partySize,
    contactName,
    contactPhone,
    remaining
}: {
    readonly partySize: string;
    readonly contactName: string;
    readonly contactPhone: string;
    readonly remaining: number | null;
}):
    | { readonly ok: false; readonly error: ReservationFormError }
    | {
          readonly ok: true;
          readonly partySize: number;
          readonly contactName: string;
          readonly contactPhone: string;
      } {
    const seats = Number(partySize);
    const max = Math.min(VENUE_RESERVATION_PARTY_SIZE_MAX, remaining ?? Number.POSITIVE_INFINITY);
    if (!Number.isInteger(seats) || seats < VENUE_RESERVATION_PARTY_SIZE_MIN || seats > max) {
        return { ok: false, error: 'partySize' };
    }
    if (contactName.trim() === '') return { ok: false, error: 'name' };
    const phone = normalizeVenueReservationPhone({ input: contactPhone });
    if (phone === null) return { ok: false, error: 'phone' };
    return { ok: true, partySize: seats, contactName: contactName.trim(), contactPhone: phone };
}

/** The editable values of a departure, as the form holds them. */
export interface DepartureValues {
    readonly startsAt: string;
    readonly capacity: number | null;
    readonly status: 'SCHEDULED' | 'FULL' | 'CANCELLED';
    readonly notes: string | null;
    readonly guideId: string | null;
}

/**
 * The patch of an edit: only what changed. Re-sending an unchanged `FULL` would
 * mark an automatically full departure as manually full, and it would no longer
 * reopen when a reservation is cancelled.
 */
export function departurePatch({
    before,
    after
}: {
    readonly before: DepartureValues;
    readonly after: DepartureValues;
}): ExperienceDeparturePatch {
    const patch: ExperienceDeparturePatch = {};
    // Minute precision: the input cannot express seconds.
    if (Math.floor(Date.parse(before.startsAt) / 60_000) !== Date.parse(after.startsAt) / 60_000) {
        patch.startsAt = after.startsAt;
    }
    if (before.capacity !== after.capacity) patch.capacity = after.capacity;
    if (before.status !== after.status) patch.status = after.status;
    if (before.notes !== after.notes) patch.notes = after.notes;
    if (before.guideId !== after.guideId) patch.guideId = after.guideId;
    return patch;
}

/** The stable refusal reason of an API error, wherever the transport put it. */
export function readDepartureReason({
    error
}: {
    readonly error: { readonly reason?: string; readonly details?: unknown };
}): string | null {
    const details = error.details as { readonly reason?: unknown } | null | undefined;
    const reason = error.reason ?? details?.reason;
    return typeof reason === 'string' && REASON_VALUES.includes(reason) ? reason : null;
}

/**
 * Whole minutes until a rate-limited request may be sent again, read from the
 * `details.retryAfter` seconds the API puts on a `RATE_LIMIT_EXCEEDED` body.
 * Rounded up and never below one, so the copy never promises «0 minutes».
 * Null for any other error, or when the API sent no usable wait.
 */
export function readRetryAfterMinutes({
    error
}: {
    readonly error: { readonly code?: string; readonly details?: unknown };
}): number | null {
    if (error.code !== 'RATE_LIMIT_EXCEEDED') return null;
    const details = error.details as { readonly retryAfter?: unknown } | null | undefined;
    const seconds = details?.retryAfter;
    if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return null;
    return Math.max(1, Math.ceil(seconds / 60));
}

/** The tone each reservation status paints with; the word always renders too. */
export const EXPERIENCE_RESERVATION_TONE: Readonly<
    Record<ExperienceReservationStatus, StatusTone>
> = {
    REQUESTED: 'warning',
    CONFIRMED: 'success',
    REJECTED: 'danger',
    EXPIRED: 'neutral',
    CANCELLED_BY_GUEST: 'neutral',
    CANCELLED_BY_OWNER: 'danger'
};

/** What the owner may do with a reservation. A started departure is read-only. */
export function experienceOwnerActions({
    status,
    startsAt,
    now
}: {
    readonly status: ExperienceReservationStatus;
    readonly startsAt: string;
    readonly now: number;
}): readonly ('accept' | 'reject' | 'cancel')[] {
    if (hasDepartureStarted({ startsAt, now })) return [];
    if (status === 'REQUESTED') return ['accept', 'reject'];
    return status === 'CONFIRMED' ? ['cancel'] : [];
}

/**
 * Groups reservations by departure: upcoming ones with requests to answer, then
 * the other upcoming ones by date, then the past ones, most recent first.
 */
export function groupByDeparture<
    T extends {
        readonly departureId: string;
        readonly startsAt: string;
        readonly status: ExperienceReservationStatus;
    }
>({
    items,
    now
}: {
    readonly items: readonly T[];
    readonly now: number;
}): readonly {
    readonly departureId: string;
    readonly startsAt: string;
    readonly items: readonly T[];
}[] {
    const groups = new Map<string, { departureId: string; startsAt: string; items: T[] }>();
    for (const item of items) {
        const group = groups.get(item.departureId) ?? {
            departureId: item.departureId,
            startsAt: item.startsAt,
            items: []
        };
        group.items.push(item);
        groups.set(item.departureId, group);
    }
    const rank = (group: { readonly startsAt: string; readonly items: readonly T[] }) => {
        if (hasDepartureStarted({ startsAt: group.startsAt, now })) return 2;
        return group.items.some((item) => item.status === 'REQUESTED') ? 0 : 1;
    };
    return [...groups.values()].sort((a, b) => {
        const byRank = rank(a) - rank(b);
        if (byRank !== 0) return byRank;
        const byDate = Date.parse(a.startsAt) - Date.parse(b.startsAt);
        return rank(a) === 2 ? -byDate : byDate;
    });
}
