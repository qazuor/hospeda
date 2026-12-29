/**
 * @file rating-format.ts
 * @description The one way the web app rounds stars and prints scores.
 */

import { formatNumber, toBcp47Locale } from '@repo/i18n/web';
import type { SupportedLocale } from './i18n';

/**
 * Rounds a rating to the nearest half star (4.7 → 4.5, 4.8 → 5).
 *
 * @param input - Options object.
 * @param input.rating - The rating to round.
 * @returns The rating rounded to a multiple of 0.5; 0 for a non-finite value.
 */
export function roundToHalfStar({ rating }: { readonly rating: number }): number {
    return Number.isFinite(rating) ? Math.round(rating * 2) / 2 : 0;
}

/**
 * Prints a score with one decimal and the page's decimal separator
 * («4,8» in es/pt, «4.8» in en).
 *
 * @param input - Options object.
 * @param input.value - The score.
 * @param input.locale - Page locale.
 * @returns The formatted score.
 */
export function formatRating({
    value,
    locale
}: {
    readonly value: number;
    readonly locale: SupportedLocale;
}): string {
    return formatNumber({
        value,
        locale: toBcp47Locale(locale),
        options: { minimumFractionDigits: 1, maximumFractionDigits: 1 }
    });
}

/**
 * Scale an external platform scores on: Booking.com uses 10, Google and Airbnb
 * use 5. Other sites are unknown, so a score above 5 is read as a 10 scale.
 *
 * @param input - Options object.
 * @param input.platform - External platform key (`BOOKING`, `GOOGLE`, ...).
 * @param input.rating - The stored score, in the platform's own scale.
 * @returns 5 or 10.
 */
export function externalRatingScale({
    platform,
    rating
}: {
    readonly platform: string;
    readonly rating: number;
}): 5 | 10 {
    if (platform === 'BOOKING') return 10;
    if (platform === 'OTHER' && rating > 5) return 10;
    return 5;
}
