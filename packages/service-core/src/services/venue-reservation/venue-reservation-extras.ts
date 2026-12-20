/**
 * venue-reservation-extras.ts
 *
 * Pure helpers of the group (HOS-2277) and birthday (HOS-2278) extensions of a
 * venue reservation. No database, no clock, no entitlement lookups: every rule
 * here is a function of its arguments so it is tested without fakes.
 *
 * @module venue-reservation/extras
 */

import { randomBytes } from 'node:crypto';
import {
    VENUE_RESERVATION_GROUP_MIN_PARTY_SIZE,
    VENUE_RESERVATION_GROUP_TOKEN_LENGTH,
    VENUE_RESERVATION_REASONS,
    type VenueBirthdayBenefit,
    type VenueBirthdayBenefitSnapshot,
    VenueReservationGroupNameSchema,
    type VenueReservationReason
} from '@repo/schemas';

/** Hex alphabet of an invite token. */
const TOKEN_PATTERN = new RegExp(`^[0-9a-f]{${VENUE_RESERVATION_GROUP_TOKEN_LENGTH}}$`);

/** Result of {@link checkGroupName}. */
export type GroupNameCheck = { readonly ok: true; readonly name: string } | { readonly ok: false };

/**
 * Checks a group name the way the request body does: trimmed, 3..80
 * characters, no link in it.
 *
 * @param params.value - What the guest typed.
 * @returns The normalized name, or `{ ok: false }`.
 */
export function checkGroupName({ value }: { readonly value: unknown }): GroupNameCheck {
    const parsed = VenueReservationGroupNameSchema.safeParse(value);
    return parsed.success ? { ok: true, name: parsed.data } : { ok: false };
}

/** Whether a party is big enough to be a named group (2 people or more). */
export function isGroupPartySize({ partySize }: { readonly partySize: number }): boolean {
    return partySize >= VENUE_RESERVATION_GROUP_MIN_PARTY_SIZE;
}

/**
 * How many OTHER people can join a group: the organizer counts inside
 * `partySize`, so a group of 6 takes 5 members.
 *
 * @param params.partySize - The reservation's party size.
 */
export function memberCapacityOf({ partySize }: { readonly partySize: number }): number {
    return Math.max(0, partySize - 1);
}

/**
 * Generates a group invite token: 16 random bytes as 32 hex characters (128 bits).
 * Issued only when a group reservation is CONFIRMED.
 */
export function generateGroupInviteToken(): string {
    return randomBytes(VENUE_RESERVATION_GROUP_TOKEN_LENGTH / 2).toString('hex');
}

/** Whether `value` has the shape of an invite token (cheap reject before any query). */
export function isInviteTokenShape({ value }: { readonly value: string }): boolean {
    return TOKEN_PATTERN.test(value);
}

/**
 * The weekday of a `YYYY-MM-DD` CALENDAR date (0 = Sunday .. 6 = Saturday),
 * computed in UTC so the machine's timezone never shifts it.
 *
 * @param params.date - A service date, `YYYY-MM-DD`.
 */
export function weekdayOfCalendarDate({ date }: { readonly date: string }): number {
    return new Date(`${date}T00:00:00Z`).getUTCDay();
}

/** The benefit text a reservation carries, copied at request time. */
export function buildBirthdaySnapshot({
    benefit
}: {
    readonly benefit: Pick<VenueBirthdayBenefit, 'titleI18n' | 'descriptionI18n' | 'requiresId'>;
}): VenueBirthdayBenefitSnapshot {
    return {
        titleI18n: { ...benefit.titleI18n },
        descriptionI18n: { ...benefit.descriptionI18n },
        requiresId: benefit.requiresId
    };
}

/** Result of {@link evaluateBirthday}. */
export type BirthdayEvaluation =
    | {
          readonly ok: true;
          readonly benefitId: string;
          readonly snapshot: VenueBirthdayBenefitSnapshot;
      }
    | { readonly ok: false; readonly reason: VenueReservationReason };

/**
 * Judges a birthday request against the venue's benefit, in the spec's order:
 * a missing or inactive benefit, then the minimum party, then the weekday of
 * the SERVICE date. It stores nothing: no date of birth, no DNI (AC-11).
 *
 * @param params.benefit - The venue's benefit, when it has one.
 * @param params.partySize - People in the reservation.
 * @param params.date - Service date, `YYYY-MM-DD`.
 * @returns The benefit id and its snapshot, or the stable refusal reason.
 */
export function evaluateBirthday({
    benefit,
    partySize,
    date
}: {
    readonly benefit: VenueBirthdayBenefit | null;
    readonly partySize: number;
    readonly date: string;
}): BirthdayEvaluation {
    if (!benefit || !benefit.isActive || benefit.deletedAt) {
        return { ok: false, reason: VENUE_RESERVATION_REASONS.BIRTHDAY_NOT_AVAILABLE };
    }
    if (benefit.minPartySize !== null && partySize < benefit.minPartySize) {
        return { ok: false, reason: VENUE_RESERVATION_REASONS.BIRTHDAY_MIN_PARTY };
    }
    if (
        benefit.validWeekdays !== null &&
        !benefit.validWeekdays.includes(weekdayOfCalendarDate({ date }))
    ) {
        return { ok: false, reason: VENUE_RESERVATION_REASONS.BIRTHDAY_DAY_NOT_VALID };
    }
    return { ok: true, benefitId: benefit.id, snapshot: buildBirthdaySnapshot({ benefit }) };
}
