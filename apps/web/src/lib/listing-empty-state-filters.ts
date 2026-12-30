/**
 * @file listing-empty-state-filters.ts
 * @description Pure helpers deciding whether a listing's zero-result state is
 * due to active filters or to a genuinely empty catalog.
 */

const hasNonEmptyText = (value: string | undefined): boolean =>
    typeof value === 'string' && value.trim().length > 0;

const hasNonEmptyCsv = (value: string | undefined): boolean =>
    (value?.split(',') ?? []).some((part) => part.trim().length > 0);

const hasFiniteNumber = (value: number | undefined): boolean =>
    typeof value === 'number' && Number.isFinite(value);

/** Parsed venue filters relevant to the listing empty-state copy. */
export interface VenueListingEmptyStateFilters {
    readonly q: string | undefined;
    readonly destinationId: string | undefined;
    readonly type: string | undefined;
    readonly priceRange: string | undefined;
    readonly isFeatured: boolean | undefined;
    readonly minRating: number | undefined;
    /**
     * Filter by amenity UUIDs (CSV). Added with the venue amenities group
     * (HOS-1787 leaf 6.10); it narrows results like any other filter.
     */
    readonly amenities: string | undefined;
    /**
     * The "apto" filter (HOS-1054): a comma-separated list of feature UUIDs.
     * It narrows results like any other filter, so a zero-result page reached
     * with only an apto selected must read as "nothing matched" rather than as
     * "there are no restaurants yet".
     */
    readonly features: string | undefined;
}

/** Parsed experience filters relevant to the listing empty-state copy. */
export interface ExperienceListingEmptyStateFilters {
    readonly q: string | undefined;
    readonly destinationId: string | undefined;
    readonly type: string | undefined;
    readonly isFeatured: boolean | undefined;
    readonly minRating: number | undefined;
    /** Raw `?amenities=` CSV (HOS-2085). */
    readonly amenities?: string | undefined;
    /** Raw `?features=` CSV (HOS-2085). */
    readonly features?: string | undefined;
    /** Price bounds in pesos (HOS-3052). */
    readonly minPrice?: number | undefined;
    readonly maxPrice?: number | undefined;
    /** `false` when the visitor excluded experiences without a price. */
    readonly includeNoPrice?: boolean | undefined;
}

/** Parsed accommodation filters relevant to the listing empty-state copy. */
export interface AccommodationListingEmptyStateFilters {
    readonly q: string | undefined;
    readonly types: ReadonlyArray<string>;
    /**
     * The legacy singular `?type=` param. It still narrows results (the page
     * forwards it to the API alongside `types`), so an old link landing on an
     * empty grid must read as "no matches", not as an empty catalog.
     */
    readonly legacyType: string | undefined;
    /** Complexes only, or none of them (HOS-55). */
    readonly family?: string | undefined;
    readonly destinationIds: string | undefined;
    readonly minPrice: number | undefined;
    readonly maxPrice: number | undefined;
    readonly hasWifi: boolean | undefined;
    readonly hasPool: boolean | undefined;
    readonly hasParking: boolean | undefined;
    readonly allowsPets: boolean | undefined;
    readonly isFeatured: boolean | undefined;
    readonly minBedrooms: number | undefined;
    readonly minBathrooms: number | undefined;
    readonly minRating: number | undefined;
    readonly maxGuests: number | undefined;
    readonly maxBedrooms: number | undefined;
    readonly maxBathrooms: number | undefined;
    readonly maxRating: number | undefined;
    readonly currency: string | undefined;
    readonly amenitiesParam: string | undefined;
    readonly featuresParam: string | undefined;
    readonly includeNoPrice: boolean | undefined;
    readonly includeNoReviews: boolean | undefined;
    readonly hasGeoRadius: boolean;
    readonly hasAvailabilityFilter: boolean;
    readonly adults: number | undefined;
    readonly childrenCount: number | undefined;
}

/**
 * Whether a zero-result venue listing is empty because the visitor applied
 * one or more real result-narrowing filters.
 */
export function hasActiveVenueListingFilters({
    q,
    destinationId,
    type,
    priceRange,
    isFeatured,
    minRating,
    amenities,
    features
}: VenueListingEmptyStateFilters): boolean {
    return Boolean(
        hasNonEmptyText(q) ||
            hasNonEmptyText(destinationId) ||
            hasNonEmptyText(type) ||
            hasNonEmptyText(priceRange) ||
            isFeatured === true ||
            hasFiniteNumber(minRating) ||
            hasNonEmptyCsv(amenities) ||
            hasNonEmptyCsv(features)
    );
}

/**
 * Whether a zero-result experiences listing is empty because the visitor
 * applied one or more real result-narrowing filters.
 */
export function hasActiveExperienceListingFilters({
    q,
    destinationId,
    type,
    isFeatured,
    minRating,
    amenities,
    features,
    minPrice,
    maxPrice,
    includeNoPrice
}: ExperienceListingEmptyStateFilters): boolean {
    return Boolean(
        hasNonEmptyText(q) ||
            hasNonEmptyText(destinationId) ||
            hasNonEmptyText(type) ||
            isFeatured === true ||
            hasFiniteNumber(minRating) ||
            hasNonEmptyCsv(amenities) ||
            hasNonEmptyCsv(features) ||
            hasFiniteNumber(minPrice) ||
            hasFiniteNumber(maxPrice) ||
            includeNoPrice === false
    );
}

/**
 * Whether a zero-result accommodations listing is empty because the visitor
 * applied one or more real result-narrowing filters.
 */
export function hasActiveAccommodationEmptyStateFilters({
    q,
    types,
    legacyType,
    family,
    destinationIds,
    minPrice,
    maxPrice,
    hasWifi,
    hasPool,
    hasParking,
    allowsPets,
    isFeatured,
    minBedrooms,
    minBathrooms,
    minRating,
    maxGuests,
    maxBedrooms,
    maxBathrooms,
    maxRating,
    currency,
    amenitiesParam,
    featuresParam,
    includeNoPrice,
    includeNoReviews,
    hasGeoRadius,
    hasAvailabilityFilter,
    adults,
    childrenCount
}: AccommodationListingEmptyStateFilters): boolean {
    return Boolean(
        hasNonEmptyText(q) ||
            types.some((type) => type.trim().length > 0) ||
            hasNonEmptyText(legacyType) ||
            hasNonEmptyText(family) ||
            hasNonEmptyCsv(destinationIds) ||
            hasFiniteNumber(minPrice) ||
            hasFiniteNumber(maxPrice) ||
            hasWifi === true ||
            hasPool === true ||
            hasParking === true ||
            allowsPets === true ||
            isFeatured === true ||
            hasFiniteNumber(minBedrooms) ||
            hasFiniteNumber(minBathrooms) ||
            hasFiniteNumber(minRating) ||
            hasFiniteNumber(maxGuests) ||
            hasFiniteNumber(maxBedrooms) ||
            hasFiniteNumber(maxBathrooms) ||
            hasFiniteNumber(maxRating) ||
            hasNonEmptyText(currency) ||
            hasNonEmptyCsv(amenitiesParam) ||
            hasNonEmptyCsv(featuresParam) ||
            typeof includeNoPrice === 'boolean' ||
            typeof includeNoReviews === 'boolean' ||
            hasGeoRadius ||
            hasAvailabilityFilter ||
            hasFiniteNumber(adults) ||
            (hasFiniteNumber(childrenCount) && (childrenCount ?? 0) > 0)
    );
}

/**
 * Normalizes the destination attraction filter so SSR and the inline client
 * script treat stale / invalid ids the same way.
 */
export function normalizeActiveDestinationAttractionIds({
    rawValue,
    validIds
}: {
    readonly rawValue: string;
    readonly validIds: ReadonlyArray<string>;
}): string[] {
    const validIdSet = new Set(validIds);
    const deduped: string[] = [];
    const seen = new Set<string>();

    for (const chunk of rawValue.split(',')) {
        const id = chunk.trim();
        if (id.length === 0 || !validIdSet.has(id) || seen.has(id)) continue;
        seen.add(id);
        deduped.push(id);
    }

    return deduped;
}
