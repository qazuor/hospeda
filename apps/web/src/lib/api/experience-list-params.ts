/**
 * @file experience-list-params.ts
 * @description Query params of `GET /api/v1/public/experiences`, kept out of
 * `endpoints.ts` (already over the file-size limit) so adding a filter does not
 * grow that file.
 */

/** Params accepted by `experiencesApi.list`. */
export interface ExperienceListParams {
    readonly page?: number;
    readonly pageSize?: number;
    readonly q?: string;
    readonly destinationId?: string;
    readonly type?: string;
    readonly isFeatured?: boolean;
    readonly minRating?: number;
    readonly maxRating?: number;
    /** Comma-separated amenity UUIDs the listing must ALL carry (HOS-2085). */
    readonly amenities?: string;
    /** Comma-separated feature UUIDs the listing must ALL carry (HOS-2085). */
    readonly features?: string;
    /** Inclusive lower bound on `priceFrom`, in integer centavos (HOS-3052). */
    readonly minPrice?: number;
    /** Inclusive upper bound on `priceFrom`, in integer centavos (HOS-3052). */
    readonly maxPrice?: number;
    /** `false` drops experiences without a numeric price (HOS-3052). */
    readonly includeNoPrice?: boolean;
    readonly sortBy?: string;
    readonly sortOrder?: 'asc' | 'desc';
    readonly includeAmenities?: boolean;
    readonly includeFeatures?: boolean;
}
