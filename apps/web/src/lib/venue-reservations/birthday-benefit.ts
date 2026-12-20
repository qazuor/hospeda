/**
 * @file birthday-benefit.ts
 * @description View rules of the venue birthday benefit (HOS-2278): the public
 * "sign" parsed fail-closed out of the venue payload, and the local check the
 * booking form runs so a guest is warned before the server answers.
 *
 * The API stays the authority (`BIRTHDAY_MIN_PARTY`, `BIRTHDAY_DAY_NOT_VALID`).
 * Nothing here touches the network or the clock.
 *
 * @module lib/venue-reservations/birthday-benefit
 */

import { resolveI18nText } from '@/lib/resolve-i18n-text';

/**
 * URL hash that opens the booking form with the birthday box checked. The public block links
 * to it and the booking island reads it; the page wraps the island in an element with this id
 * (without the `#`).
 */
export const BIRTHDAY_BOOKING_HASH = '#reservar-cumple';

/** The benefit as the public listing shows it (already resolved to one locale). */
export interface VenueBirthdayBenefitView {
    readonly title: string;
    readonly description: string;
    readonly minPartySize: number | null;
    readonly requiresId: boolean;
    /** `0` = Sunday .. `6` = Saturday, or `null` for every day. */
    readonly validWeekdays: readonly number[] | null;
}

/** Why the chosen party or day does not meet the benefit's conditions. */
export type BirthdayConditionIssue = 'min_party' | 'day_not_valid';

function parseWeekdays(raw: unknown): readonly number[] | null {
    if (!Array.isArray(raw)) return null;
    const days = raw.filter(
        (day): day is number =>
            typeof day === 'number' && Number.isInteger(day) && day >= 0 && day <= 6
    );
    return days.length > 0 ? [...new Set(days)].sort((a, b) => a - b) : null;
}

/**
 * Reads the `birthdayBenefit` of a public venue payload. Fail-closed: anything
 * that is not a well-formed benefit with a visible title is "no benefit", so a
 * stale or malformed payload never renders a half-sign.
 *
 * @param params.raw - The raw `birthdayBenefit` value of the payload.
 * @param params.locale - Active locale for the text fields.
 */
export function parseBirthdayBenefit({
    raw,
    locale
}: {
    readonly raw: unknown;
    readonly locale: string;
}): VenueBirthdayBenefitView | null {
    if (!raw || typeof raw !== 'object') return null;
    const item = raw as Record<string, unknown>;
    const title = resolveI18nText(item.title as never, locale).trim();
    if (!title) return null;
    const min = item.minPartySize;
    return {
        title,
        description: resolveI18nText(item.description as never, locale).trim(),
        minPartySize: typeof min === 'number' && Number.isInteger(min) && min >= 2 ? min : null,
        requiresId: item.requiresId === true,
        validWeekdays: parseWeekdays(item.validWeekdays)
    };
}

/**
 * Weekday of a `YYYY-MM-DD` service date read as a calendar date (no timezone
 * shift), `0` = Sunday. Returns `null` for anything that is not a date.
 *
 * @param params.date - The service date.
 */
export function weekdayOfServiceDate({ date }: { readonly date: string }): number | null {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
    const ms = Date.parse(`${date}T00:00:00Z`);
    return Number.isNaN(ms) ? null : new Date(ms).getUTCDay();
}

/**
 * The local warnings for a birthday request. An empty list means "nothing to
 * warn about" (the server may still refuse).
 *
 * @param params.benefit - The venue's benefit.
 * @param params.partySize - People in the request (0 when not typed yet).
 * @param params.date - Service date, or an empty string while it is not chosen.
 */
export function birthdayConditionIssues({
    benefit,
    partySize,
    date
}: {
    readonly benefit: Pick<VenueBirthdayBenefitView, 'minPartySize' | 'validWeekdays'>;
    readonly partySize: number;
    readonly date: string;
}): readonly BirthdayConditionIssue[] {
    const issues: BirthdayConditionIssue[] = [];
    if (benefit.minPartySize !== null && partySize > 0 && partySize < benefit.minPartySize) {
        issues.push('min_party');
    }
    const weekday = weekdayOfServiceDate({ date });
    if (benefit.validWeekdays && weekday !== null && !benefit.validWeekdays.includes(weekday)) {
        issues.push('day_not_valid');
    }
    return issues;
}
