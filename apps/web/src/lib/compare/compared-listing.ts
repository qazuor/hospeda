/**
 * @file compared-listing.ts
 * @description View models of the venue and experience comparison matrix
 * (HOS-3128): the compare endpoints' PUBLIC projection turned into the flat,
 * display-ready shape the matrix rows read.
 *
 * Pure (no React, no i18n): labels are resolved by the matrix. The raw item is
 * the {@link VenueComparisonItem} / {@link ExperienceComparisonItem} the API
 * sends; the card transforms already used by the listing pages resolve the
 * multilingual name, the cover image, the rating and the opening hours so the
 * comparison never disagrees with the card the user just clicked.
 *
 * @module lib/compare/compared-listing
 */

import type { ExperienceCardData, VenueCardData } from '@/data/types';
import { toExperienceCardProps, toVenueCardProps } from '@/lib/api/transforms';
import { resolveExperiencePriceDisplay } from '@/lib/experience/price-display';

/** Fields every compared listing carries, whatever its vertical. */
export interface ComparedListingBase {
    readonly id: string;
    readonly slug: string;
    readonly name: string;
    /** Cover image URL, or `null` when the listing has none. */
    readonly imageUrl: string | null;
    /** Enum value of the listing sub-type (`RESTAURANT`, `EXCURSION`, ...). */
    readonly type: string;
    /** Destination (city) name, or `null` when the join carried none. */
    readonly destinationName: string | null;
    /** Average rating, `0` when unrated. */
    readonly averageRating: number;
    readonly reviewsCount: number;
    /** Amenity catalog slugs (i18n keys), in the server's importance order. */
    readonly amenitySlugs: readonly string[];
    /** Feature catalog slugs (i18n keys), in the server's importance order. */
    readonly featureSlugs: readonly string[];
}

/** Whether a venue charges an entry. */
export type VenueEntryKind = 'free' | 'paid' | 'varies';

/** One compared venue. */
export interface ComparedVenue extends ComparedListingBase {
    /** Price tier (`BUDGET` | `MID` | `HIGH` | `PREMIUM`), `null` when unset. */
    readonly priceRange: string | null;
    /** Entry kind of the nightlife section; `null` when the venue declares none. */
    readonly entryKind: VenueEntryKind | null;
    /** Cover-charge floor in centavos; `null` unless the entry is paid. */
    readonly entryPriceFromCents: number | null;
    /** Weekly opening hours, `null` when the owner configured none. */
    readonly openingHours: VenueCardData['openingHours'];
}

/** One compared experience. */
export interface ComparedExperience extends ComparedListingBase {
    /** Price in centavos; `null` when it is on request. */
    readonly priceCents: number | null;
    /** Billing unit (`per_person`, `per_day`, ...); `null` when not billable. */
    readonly priceUnit: string | null;
    /** Duration in minutes; `null` when not declared. */
    readonly durationMinutes: number | null;
}

/** Slugs of a catalog-joined array (`amenities` / `features`), ignoring malformed rows. */
function slugsOf(raw: unknown): readonly string[] {
    if (!Array.isArray(raw)) return [];
    return (raw as Array<Record<string, unknown>>)
        .map((row) => (typeof row.slug === 'string' ? row.slug : ''))
        .filter((slug) => slug.length > 0);
}

/** Cover image of a card transform, `null` for the placeholder fallback. */
function coverOf(card: VenueCardData | ExperienceCardData): string | null {
    const url = card.featuredImage.url;
    return url.length > 0 && !url.includes('/placeholder-') ? url : null;
}

/** Narrows an unknown value to a venue entry kind. */
function toEntryKind(value: unknown): VenueEntryKind | null {
    return value === 'free' || value === 'paid' || value === 'varies' ? value : null;
}

/**
 * Builds the view model of one compared venue.
 *
 * @param input.item - Raw item of the venue compare response.
 * @param input.locale - Locale used to resolve multilingual text.
 * @returns The display-ready venue.
 */
export function toComparedVenue({
    item,
    locale
}: {
    readonly item: Record<string, unknown>;
    readonly locale: string;
}): ComparedVenue {
    const card = toVenueCardProps({ item, locale });
    const entryKind = toEntryKind(item.entryKind);
    const entryPrice = typeof item.entryPriceFrom === 'number' ? item.entryPriceFrom : null;
    return {
        id: card.id,
        slug: card.slug,
        name: card.name,
        imageUrl: coverOf(card),
        type: card.type,
        destinationName: card.destinationName || null,
        averageRating: card.averageRating,
        reviewsCount: card.reviewsCount,
        amenitySlugs: slugsOf(item.amenities),
        featureSlugs: slugsOf(item.features),
        priceRange: card.priceRange,
        entryKind,
        entryPriceFromCents: entryKind === 'paid' ? entryPrice : null,
        openingHours: card.openingHours
    };
}

/**
 * Builds the view model of one compared experience.
 *
 * @param input.item - Raw item of the experience compare response.
 * @param input.locale - Locale used to resolve multilingual text.
 * @returns The display-ready experience.
 */
export function toComparedExperience({
    item,
    locale
}: {
    readonly item: Record<string, unknown>;
    readonly locale: string;
}): ComparedExperience {
    const card = toExperienceCardProps({ item, locale });
    const price = resolveExperiencePriceDisplay(card);
    return {
        id: card.id,
        slug: card.slug,
        name: card.name,
        imageUrl: coverOf(card),
        type: card.type,
        destinationName: card.destinationName || null,
        averageRating: card.averageRating,
        reviewsCount: card.reviewsCount,
        amenitySlugs: slugsOf(item.amenities),
        featureSlugs: slugsOf(item.features),
        priceCents: price.kind === 'amount' ? price.cents : null,
        priceUnit: price.kind === 'amount' ? card.priceUnit : null,
        durationMinutes: typeof item.durationMinutes === 'number' ? item.durationMinutes : null
    };
}

/**
 * The ids holding the best value of a numeric attribute (ties included).
 *
 * @param input.items - Compared listings.
 * @param input.pick - Extracts the number to rank; `null`/`undefined` skips the item.
 * @param input.prefer - `'min'` for the cheapest, `'max'` for the highest rating.
 * @returns The winning ids; empty with fewer than two comparable values.
 */
export function bestIdsBy<T extends { readonly id: string }>({
    items,
    pick,
    prefer
}: {
    readonly items: readonly T[];
    readonly pick: (item: T) => number | null | undefined;
    readonly prefer: 'min' | 'max';
}): readonly string[] {
    const ranked = items.flatMap((item) => {
        const value = pick(item);
        return typeof value === 'number' && Number.isFinite(value) ? [{ id: item.id, value }] : [];
    });
    if (ranked.length < 2) return [];
    const target = Math[prefer](...ranked.map((entry) => entry.value));
    return ranked.filter((entry) => entry.value === target).map((entry) => entry.id);
}
