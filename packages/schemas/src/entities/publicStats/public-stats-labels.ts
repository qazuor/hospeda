/**
 * @file public-stats-labels.ts
 * @description Human labels of the ranked rows of the public stats figures
 * (HOS-3217, HOS-3231). The public page and the admin preview both resolve them
 * here, so a row never reads as its raw key in one of the two. Pure: the caller
 * passes the `public-stats` copy of its locale.
 */

import { getArgentineProvinceName } from './public-stats-provinces.js';

/** Locales the stats figures are printed in. */
export type PublicStatsLabelLocale = 'es' | 'en' | 'pt';

/** The part of the `public-stats` namespace the row labels need. */
export interface PublicStatsLabelCopy {
    readonly channelNames: Readonly<Record<string, string>>;
    readonly deviceNames: Readonly<Record<string, string>>;
    readonly contactNames: Readonly<Record<string, string>>;
    readonly verticals: Readonly<Record<string, string>>;
    /** Listing-type names per vertical, keyed by the UPPERCASE enum value. */
    readonly typeNames?: Readonly<Record<string, Readonly<Record<string, string>>>>;
}

/**
 * Human name of a country code (`AR` becomes `Argentina`). Falls back to the
 * code when the runtime cannot name it.
 *
 * @param input.code - ISO 3166-1 alpha-2
 * @param input.locale - Locale
 */
export function getPublicStatsCountryName({
    code,
    locale
}: {
    readonly code: string;
    readonly locale: PublicStatsLabelLocale;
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
 * @param input.locale - Locale
 */
export function getPublicStatsRegionName({
    key,
    locale
}: {
    readonly key: string;
    readonly locale: PublicStatsLabelLocale;
}): string {
    return getArgentineProvinceName({ region: key, locale }) ?? key;
}

/** `COUNTRY_HOUSE` becomes `Country house`: the fallback label of a key. */
function humanize(key: string): string {
    const text = key.replace(/_/g, ' ').toLowerCase();
    return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Label of one ranked row. Metrics whose keys already are names (destinations,
 * pages, cities...) return the key unchanged. A category key is a vertical
 * (`accommodation`) for the `all` scope and a listing type (`CABIN`) within one
 * vertical.
 *
 * @param input.metric - Metric the row belongs to
 * @param input.key - Raw row key
 * @param input.copy - `public-stats` copy of the locale
 * @param input.locale - Locale
 * @param input.vertical - Scope of the list, to name listing types
 */
export function getPublicStatsRowLabel({
    metric,
    key,
    copy,
    locale,
    vertical
}: {
    readonly metric: string;
    readonly key: string;
    readonly copy: PublicStatsLabelCopy;
    readonly locale: PublicStatsLabelLocale;
    readonly vertical?: string | undefined;
}): string {
    switch (metric) {
        case 'countries':
            return getPublicStatsCountryName({ code: key, locale });
        case 'regions':
            return getPublicStatsRegionName({ key, locale });
        case 'devices':
            return copy.deviceNames[key.toLowerCase()] ?? humanize(key);
        case 'channels':
            return copy.channelNames[key] ?? humanize(key);
        case 'contactClicks':
            return copy.contactNames[key] ?? humanize(key);
        case 'topCategories':
        case 'publishedListingsByType': {
            const verticalName = copy.verticals[key];
            if (verticalName !== undefined && key !== 'all') return verticalName;
            const typeName = vertical === undefined ? undefined : copy.typeNames?.[vertical]?.[key];
            return typeName ?? humanize(key);
        }
        default:
            return key;
    }
}
