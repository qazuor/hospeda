/**
 * Schemas of the conversion of listings into a complex or hotel (HOS-55).
 *
 * The service writes the row; `status`, the timestamps and the `_by` columns
 * are never accepted as caller input, only `kind`, the target, the sources and
 * the plan.
 *
 * @module entities/accommodation-conversion
 */
import { z } from 'zod';
import {
    AccommodationConversionIdSchema,
    AccommodationIdSchema,
    UserIdSchema
} from '../../common/id.schema.js';
import {
    ACCOMMODATION_CONVERSION_KINDS,
    ACCOMMODATION_CONVERSION_STATUSES,
    ACCOMMODATION_CONVERSION_TARGET_FAMILIES
} from '../../enums/accommodation-conversion.enum.js';
import { ConversionPlanSchema } from './conversion-plan.schema.js';

/** The two kinds of conversion: `CONVERT` turns one listing into a multi-unit one, `MERGE` joins several. */
export const AccommodationConversionKindSchema = z.enum(ACCOMMODATION_CONVERSION_KINDS);

/** The lifecycle of a conversion, from `REQUESTED` to a terminal state. */
export const AccommodationConversionStatusSchema = z.enum(ACCOMMODATION_CONVERSION_STATUSES);

/** The family a listing is converted to: `COMPLEX` or `HOTEL`. */
export const AccommodationConversionTargetFamilySchema = z.enum(
    ACCOMMODATION_CONVERSION_TARGET_FAMILIES
);

/**
 * The stored row of `accommodation_conversion`, mapping 1-to-1 to the table.
 * `plan`, `snapshot` and `result` are free JSONB here, so a row always reads; the
 * content of the plan is {@link ConversionPlanSchema}.
 */
export const AccommodationConversionSchema = z.object({
    id: AccommodationConversionIdSchema,
    kind: AccommodationConversionKindSchema,
    status: AccommodationConversionStatusSchema,
    ownerId: UserIdSchema,
    targetAccommodationId: AccommodationIdSchema,
    targetFamily: AccommodationConversionTargetFamilySchema,
    note: z.string().max(500).nullable(),
    plan: z.record(z.string(), z.unknown()).nullable(),
    planHash: z.string().max(64).nullable(),
    preparedById: UserIdSchema.nullable(),
    preparedAt: z.coerce.date().nullable(),
    acceptedAt: z.coerce.date().nullable(),
    acceptedById: UserIdSchema.nullable(),
    appliedAt: z.coerce.date().nullable(),
    appliedById: UserIdSchema.nullable(),
    snapshot: z.record(z.string(), z.unknown()).nullable(),
    result: z.record(z.string(), z.unknown()).nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
    createdById: UserIdSchema.nullable(),
    updatedById: UserIdSchema.nullable()
});

/**
 * The address a listing is left with once a merge joined it to another one. It frees its own, which
 * redirects to the listing that stays, and it opens no page. No other listing has this one.
 *
 * @param accommodationId - The listing that was joined.
 */
export const mergedAccommodationSlug = (accommodationId: string): string =>
    `merged-${accommodationId}`;

/** A stored `accommodation_conversion` row. */
export type AccommodationConversion = z.infer<typeof AccommodationConversionSchema>;

/**
 * The `details.reason` values of a `CONVERSION_SOURCES_INVALID` refusal: why one
 * or more of the requested listings cannot be converted.
 */
export const ACCOMMODATION_CONVERSION_SOURCE_REASONS = [
    'NOT_FOUND',
    'MIXED_OWNERS',
    'DELETED',
    'MODERATED',
    'ARCHIVED',
    'NOT_SINGLE',
    'ALREADY_IN_CONVERSION',
    'SOURCE_COUNT',
    'PAID_ADDON',
    'GROUP_INCOMPLETE'
] as const;

/** One member of {@link ACCOMMODATION_CONVERSION_SOURCE_REASONS}. */
export type AccommodationConversionSourceReason =
    (typeof ACCOMMODATION_CONVERSION_SOURCE_REASONS)[number];

/**
 * The input of {@link requestConversion}: `sourceIds` holds the ORIGINS only —
 * the target travels in `targetId` and also gets a source row, so one rule
 * covers every listing. `CONVERT` takes no origins; `MERGE` takes one to 49
 * (two to fifty listings with the target).
 */
export const RequestConversionInputSchema = z
    .object({
        kind: AccommodationConversionKindSchema,
        targetId: AccommodationIdSchema,
        sourceIds: z.array(AccommodationIdSchema).max(50),
        targetFamily: AccommodationConversionTargetFamilySchema,
        note: z.string().max(500).nullable().optional()
    })
    .strict();

/** Input of {@link requestConversion}. */
export type RequestConversionInput = z.infer<typeof RequestConversionInputSchema>;

/**
 * The input of {@link savePlan}. The hash of the plan is not part of it: the server
 * always computes it, and a request that sends one is refused.
 */
export const SaveConversionPlanInputSchema = z.object({ plan: ConversionPlanSchema }).strict();

/** Input of {@link savePlan}. */
export type SaveConversionPlanInput = z.infer<typeof SaveConversionPlanInputSchema>;
