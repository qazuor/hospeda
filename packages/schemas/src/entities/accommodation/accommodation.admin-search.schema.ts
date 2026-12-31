/**
 * Admin Search Schema for Accommodations
 *
 * Extends the base admin search schema with accommodation-specific filters
 * for use in admin list endpoints.
 */
import { z } from 'zod';
import { AdminSearchBaseSchema } from '../../common/admin-search.schema.js';
import { createBooleanQueryParam } from '../../common/boolean-params.js';
import { ACCOMMODATION_FAMILIES } from '../../enums/accommodation-family.enum.js';
import { AccommodationTypeEnumSchema } from '../../enums/index.js';
import { PublicationStatusEnum } from '../../enums/publication-status.enum.js';

/**
 * Admin search schema for accommodations.
 * Extends base admin search with accommodation-specific filters.
 *
 * @example
 * ```ts
 * const params = AccommodationAdminSearchSchema.parse({
 *   page: 1,
 *   pageSize: 20,
 *   type: 'HOTEL',
 *   minPrice: 50,
 *   maxPrice: 500
 * });
 * ```
 */
export const AccommodationAdminSearchSchema = AdminSearchBaseSchema.extend({
    /**
     * Filter by `publicationStatus` (HOS-1641). REPLACES the base `status`,
     * which is a `LifecycleStatusEnum` filter: accommodations no longer carry a
     * lifecycle column, so the panel filters on the six `PublicationStatusEnum`
     * values instead. `'all'` (the default) does not filter. Same override as
     * `HostTradeBenefitUsageAdminSearchSchema`.
     */
    status: z
        .enum(['all', ...Object.values(PublicationStatusEnum)] as [string, ...string[]])
        .default('all')
        .describe('Filter by publication status. Use "all" to show all statuses'),

    /** Filter by accommodation type */
    type: AccommodationTypeEnumSchema.optional().describe('Filter by accommodation type'),

    /**
     * Filter by category (HOS-55): the stored value, so a complex and a hotel are asked for
     * apart. Not the `SINGLE` or `MULTI` of the public search. Absent means every category.
     */
    family: z.enum(ACCOMMODATION_FAMILIES).optional().describe('Filter by category'),

    /** Filter by destination UUID */
    destinationId: z
        .string()
        .uuid({ message: 'zodError.admin.search.accommodation.destinationId.uuid' })
        .optional()
        .describe('Filter by destination'),

    /** Filter by owner UUID */
    ownerId: z
        .string()
        .uuid({ message: 'zodError.admin.search.accommodation.ownerId.uuid' })
        .optional()
        .describe('Filter by owner'),

    /** Filter featured accommodations */

    /** Minimum price per night */
    minPrice: z.coerce
        .number()
        .min(0, { message: 'zodError.admin.search.accommodation.minPrice.min' })
        .optional()
        .describe('Minimum price per night'),

    /** Maximum price per night */
    maxPrice: z.coerce
        .number()
        .min(0, { message: 'zodError.admin.search.accommodation.maxPrice.min' })
        .optional()
        .describe('Maximum price per night'),

    /**
     * HOS-3026: leave out accommodations owned by an internal test account
     * (`users.is_internal_account`). Only aggregate counts (the admin dashboard
     * KPI) send it; the management list never does, so those listings stay
     * visible and manageable. Absent means no filter.
     */
    excludeInternalOwners: createBooleanQueryParam(
        'Leave out accommodations owned by an internal test account'
    )
});

/**
 * Type inferred from {@link AccommodationAdminSearchSchema}.
 * Represents the validated admin search parameters for accommodations.
 */
export type AccommodationAdminSearch = z.infer<typeof AccommodationAdminSearchSchema>;
