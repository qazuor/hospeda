/**
 * What the conversion routes take and answer (HOS-55, U13.13).
 *
 * The admin sees the whole procedure. The owner gets a projection of their own: no notes, and
 * nothing about who prepared it.
 *
 * @module entities/accommodation-conversion/http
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
import { ACCOMMODATION_FAMILIES } from '../../enums/accommodation-family.enum.js';
import { ConversionPreviewSchema } from './conversion-preview.schema.js';

const kind = z.enum(ACCOMMODATION_CONVERSION_KINDS);
const status = z.enum(ACCOMMODATION_CONVERSION_STATUSES);
const targetFamily = z.enum(ACCOMMODATION_CONVERSION_TARGET_FAMILIES);

/**
 * Body of `POST /protected/accommodations/:id/conversion-requests`. The listing of the path stays;
 * `sourceIds` are the ones that join it. None: that listing alone becomes a complex or hotel.
 */
export const OwnerConversionRequestBodySchema = z
    .object({
        sourceIds: z.array(AccommodationIdSchema).max(50),
        /** Without it, what the listing already is, or a complex. */
        targetFamily: targetFamily.optional(),
        note: z.string().trim().max(500).nullable().optional()
    })
    .strict();

/** Body of the request of an owner. */
export type OwnerConversionRequestBody = z.infer<typeof OwnerConversionRequestBodySchema>;

/** Body of `POST /:id/conversion/:conversionId/accept`: the hash of the plan the owner saw. */
export const AcceptConversionBodySchema = z
    .object({ planHash: z.string().trim().min(1).max(64) })
    .strict();

/** Body of an acceptance. */
export type AcceptConversionBody = z.infer<typeof AcceptConversionBodySchema>;

/** A conversion, as its owner sees it. */
export const OwnerConversionSchema = z.object({
    id: AccommodationConversionIdSchema,
    kind,
    status,
    /** The listing that stays. */
    targetAccommodationId: AccommodationIdSchema,
    targetFamily,
    acceptedAt: z.coerce.date().nullable(),
    createdAt: z.coerce.date()
});

/** A conversion, as its owner sees it. */
export type OwnerConversion = z.infer<typeof OwnerConversionSchema>;

/** Answer of a request: 201 with a new conversion, or 200 with the one that was open. */
export const OwnerConversionRequestResultSchema = OwnerConversionSchema.extend({
    alreadyExisted: z.boolean()
});

/**
 * Answer of `GET /:id/conversion`. `preview` and `planHash` go together, once it was sent. Both are
 * `null` before that, and once the listings are not the ones the plan was sent for: the team has to
 * send it again.
 */
export const OwnerConversionDetailSchema = OwnerConversionSchema.extend({
    preview: ConversionPreviewSchema.nullable(),
    planHash: z.string().nullable()
});

/** The open conversion of a listing, as its owner sees it. */
export type OwnerConversionDetail = z.infer<typeof OwnerConversionDetailSchema>;

/** Filters of `GET /admin/accommodations/conversions`, besides the page. */
export const ConversionAdminFilterSchema = z.object({ status: status.optional() });

/** A conversion, as the admin sees it after each move. */
export const ConversionAdminSchema = z.object({
    id: AccommodationConversionIdSchema,
    kind,
    status,
    ownerId: UserIdSchema,
    targetAccommodationId: AccommodationIdSchema,
    targetFamily,
    note: z.string().nullable(),
    planHash: z.string().nullable(),
    preparedById: UserIdSchema.nullable(),
    preparedAt: z.coerce.date().nullable(),
    acceptedAt: z.coerce.date().nullable(),
    appliedById: UserIdSchema.nullable(),
    appliedAt: z.coerce.date().nullable(),
    createdById: UserIdSchema.nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date()
});

/** A conversion, as the admin sees it. */
export type ConversionAdmin = z.infer<typeof ConversionAdminSchema>;

/** Answer of `POST /admin/accommodations/conversions`. */
export const ConversionAdminCreateResultSchema = ConversionAdminSchema.extend({
    alreadyExisted: z.boolean()
});

/** One row of the list of conversions. */
export const ConversionAdminListItemSchema = ConversionAdminSchema.pick({
    id: true,
    kind: true,
    status: true,
    ownerId: true,
    targetAccommodationId: true,
    targetFamily: true,
    preparedAt: true,
    acceptedAt: true,
    appliedAt: true,
    createdAt: true
}).extend({
    targetName: z.string(),
    ownerName: z.string().nullable(),
    /** The listings that take part, the one that stays included. */
    listingCount: z.number().int()
});

/** One row of the list of conversions. */
export type ConversionAdminListItem = z.infer<typeof ConversionAdminListItemSchema>;

/** A listing that takes part in a conversion. */
export const ConversionAdminListingSchema = z.object({
    id: AccommodationIdSchema,
    name: z.string(),
    slug: z.string(),
    family: z.enum(ACCOMMODATION_FAMILIES),
    publicationStatus: z.string(),
    /** Whether it is the one that stays. */
    isTarget: z.boolean()
});

/** A listing that takes part in a conversion. */
export type ConversionAdminListing = z.infer<typeof ConversionAdminListingSchema>;

/**
 * Answer of `GET /admin/accommodations/conversions/:conversionId`. `plan` and `proposal` have the
 * shape of `ConversionPlan`; they are free here so that an old one can still be read.
 */
export const ConversionAdminDetailSchema = ConversionAdminSchema.extend({
    listings: z.array(ConversionAdminListingSchema),
    /** The saved plan. */
    plan: z.record(z.string(), z.unknown()).nullable(),
    /** The plan to start from. `null` once it is closed, or if the listings do not allow one. */
    proposal: z.record(z.string(), z.unknown()).nullable(),
    /** How many rows of each kind were moved, once applied. */
    result: z.record(z.string(), z.unknown()).nullable()
});

/** A conversion with its listings, its plan and the proposal. */
export type ConversionAdminDetail = z.infer<typeof ConversionAdminDetailSchema>;

/** Answer of `GET /admin/accommodations/conversions/:conversionId/preview`. */
export const ConversionPreviewResultSchema = z.object({
    preview: ConversionPreviewSchema,
    planHash: z.string()
});
