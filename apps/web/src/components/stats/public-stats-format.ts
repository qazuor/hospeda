/**
 * @file public-stats-format.ts
 * @description Pure formatting helpers of the public stats island (HOS-3217):
 * numbers (with the `aprox.` marker), dates, region/country names and the
 * tracking-mode marker. No React, no fetch.
 */

import { getArgentineProvinceName, type PublicStatsTrackingModeEntry } from '@repo/schemas';

/** Locales of the page. */
export type StatsLocale = 'es' | 'en' | 'pt';

/**
 * Formats a published value. An approximate value gets a `+` in front
 * (`+2.300`): it is a floor, not an exact count. The `aprox.` word is for
 * running text, the `+` for cards.
 *
 * @param input.value - Published number
 * @param input.approximate - True when rounding changed it
 * @param input.locale - Page locale
 */
export function formatStatValue({
    value,
    approximate,
    locale
}: {
    readonly value: number;
    readonly approximate?: boolean;
    readonly locale: StatsLocale;
}): string {
    // 'always': Spanish groups from 5 digits by default, but the page shows `+2.300`.
    const formatted = new Intl.NumberFormat(locale, { useGrouping: 'always' }).format(value);
    return approximate === true ? `+${formatted}` : formatted;
}

/**
 * Formats a `YYYY-MM-DD` date as a medium local date. Parsed as a calendar date
 * (noon UTC) so no timezone shifts it a day.
 *
 * @param input.date - `YYYY-MM-DD`
 * @param input.locale - Page locale
 */
export function formatStatDate({
    date,
    locale
}: {
    readonly date: string;
    readonly locale: StatsLocale;
}): string {
    const [y, m, d] = date.split('-').map(Number) as [number, number, number];
    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(
        new Date(Date.UTC(y, m - 1, d, 12))
    );
}

/**
 * Formats a month key (`YYYY-MM` or `YYYY-MM-DD`) as a short month name.
 *
 * @param input.key - Month key
 * @param input.locale - Page locale
 */
export function formatStatMonth({
    key,
    locale
}: {
    readonly key: string;
    readonly locale: StatsLocale;
}): string {
    const [y, m] = key.split('-').map(Number) as [number, number];
    return new Intl.DateTimeFormat(locale, {
        month: 'short',
        year: '2-digit',
        timeZone: 'UTC'
    }).format(new Date(Date.UTC(y, m - 1, 1, 12)));
}

/**
 * Human name of a country code (`AR` becomes `Argentina`). Falls back to the
 * code when the runtime cannot name it.
 *
 * @param input.code - ISO 3166-1 alpha-2
 * @param input.locale - Page locale
 */
export function countryName({
    code,
    locale
}: {
    readonly code: string;
    readonly locale: StatsLocale;
}): string {
    try {
        return new Intl.DisplayNames([locale], { type: 'region' }).of(code.toUpperCase()) ?? code;
    } catch {
        return code;
    }
}

/**
 * Human name of a region row. `AR-X` keys resolve through the provinces table;
 * anything else is shown as the raw key.
 *
 * @param input.key - Region key
 * @param input.locale - Page locale
 */
export function regionName({
    key,
    locale
}: {
    readonly key: string;
    readonly locale: StatsLocale;
}): string {
    return getArgentineProvinceName({ region: key, locale }) ?? key;
}

/** What the tracking-mode note says about the period. */
export interface TrackingModeNote {
    /** `consent` or `all`: the criterion in force at the end of the period. */
    readonly mode: PublicStatsTrackingModeEntry['mode'];
    /** Date it started, `YYYY-MM-DD`, or null when unknown. */
    readonly since: string | null;
    /** True when the criterion changed inside the period (a jump marker is due). */
    readonly changedInPeriod: boolean;
}

/**
 * Derives the tracking-mode note for a period from the snapshot history: the
 * mode in force at the end, and whether it changed inside `[from, to]` (then the
 * numbers jump and the page says so, AC-16).
 *
 * @param input.history - Mode history, oldest first
 * @param input.from - Period start, `YYYY-MM-DD`
 * @param input.to - Period end, `YYYY-MM-DD`
 */
export function resolveTrackingModeNote({
    history,
    from,
    to
}: {
    readonly history: readonly PublicStatsTrackingModeEntry[] | undefined;
    readonly from: string;
    readonly to: string;
}): TrackingModeNote | null {
    const last = history?.[history.length - 1];
    if (!last) return null;
    const day = (since: string | null): string | null => (since ? since.slice(0, 10) : null);
    const lastSince = day(last.since);
    const changedInPeriod =
        history !== undefined &&
        history.length > 1 &&
        lastSince !== null &&
        lastSince > from &&
        lastSince <= to;
    return { mode: last.mode, since: lastSince, changedInPeriod };
}

/** A flat `type -> label` map as the locale files hold it. */
type TypeLabelMap = Readonly<Record<string, unknown>>;

/**
 * Builds the listing-type names the stats cards print, reusing the labels the
 * rest of the site already translates (accommodation: `common.enums.accommodationType`,
 * venue: `venue.types`, experience: `experience.type`). Keys are upper-cased so a
 * category row, which carries the DB enum value (`COUNTRY_HOUSE`), finds its name
 * whatever case the source file uses. Non-string entries are ignored.
 *
 * @param input.accommodation - `common.enums.accommodationType` of the locale
 * @param input.venue - `venue.types` of the locale
 * @param input.experience - `experience.type` of the locale
 */
export function buildStatsTypeNames({
    accommodation,
    venue,
    experience
}: {
    readonly accommodation: TypeLabelMap;
    readonly venue: TypeLabelMap;
    readonly experience: TypeLabelMap;
}): Readonly<Record<'accommodation' | 'venue' | 'experience', Readonly<Record<string, string>>>> {
    const upper = (map: TypeLabelMap): Record<string, string> =>
        Object.fromEntries(
            Object.entries(map)
                .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
                .map(([key, label]) => [key.toUpperCase(), label])
        );
    return {
        accommodation: upper(accommodation),
        venue: upper(venue),
        experience: upper(experience)
    };
}
