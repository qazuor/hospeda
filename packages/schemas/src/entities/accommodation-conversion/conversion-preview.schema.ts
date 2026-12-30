/**
 * What a conversion will do, as the routes answer it (HOS-55, docs/06 section 5). The service
 * builds it (`ConversionPreview`, in `@repo/service-core`).
 *
 * @module entities/accommodation-conversion/conversion-preview
 */
import { z } from 'zod';
import {
    AccommodationIdSchema,
    AccommodationMediaIdSchema,
    AmenityIdSchema,
    DestinationIdSchema,
    FeatureIdSchema,
    IdSchema
} from '../../common/id.schema.js';
import { ACCOMMODATION_CONVERSION_TARGET_FAMILIES } from '../../enums/accommodation-conversion.enum.js';
import { AccommodationTypeEnumSchema } from '../../enums/accommodation-type.schema.js';
import { UNIT_NOUNS, UNIT_STATUSES } from '../../enums/accommodation-unit.enum.js';

const count = z.number().int();

const ConversionNoticeSchema = z.discriminatedUnion('code', [
    z.object({
        code: z.literal('ADDRESS_CORRECTED'),
        listingId: AccommodationIdSchema,
        street: z.string(),
        number: z.string(),
        destinationId: DestinationIdSchema,
        reason: z.string()
    }),
    z.object({ code: z.literal('PRICE_CORRECTED'), listingId: AccommodationIdSchema }),
    z.object({
        code: z.enum(['PHOTOS_ARCHIVED', 'REPEATED_REVIEWS', 'PROMOTIONS_ENDING']),
        count
    }),
    z.object({
        code: z.literal('GROUP_INCOMPLETE'),
        groupId: IdSchema,
        missing: z.array(z.string())
    }),
    z.object({
        code: z.literal('GROUP_PHOTOS_DEPEND_ON_PLAN'),
        groups: z.array(z.object({ groupId: IdSchema, photos: count }))
    }),
    z.object({ code: z.literal('NO_COVER') })
]);

const ConversionImpedimentSchema = z.object({
    code: z.string(),
    /** Only listings of the owner of the conversion. */
    listingIds: z.array(AccommodationIdSchema),
    details: z.object({
        reason: z.string().optional(),
        listingIds: z.array(AccommodationIdSchema),
        unitName: z.null().optional(),
        listingName: z.string().optional()
    })
});

/** The preview of a conversion: what stays, moves and is lost, and what the plan covers. */
export const ConversionPreviewSchema = z.object({
    stays: z.object({
        listingId: AccommodationIdSchema,
        slug: z.string(),
        name: z.string(),
        summary: z.string(),
        description: z.string(),
        family: z.enum(ACCOMMODATION_CONVERSION_TARGET_FAMILIES),
        type: AccommodationTypeEnumSchema,
        unitNoun: z.enum(UNIT_NOUNS),
        coverPhotoId: AccommodationMediaIdSchema.nullable(),
        /** In units of the currency. `null` when no group has every value. */
        priceFrom: z.object({ price: z.number(), currency: z.string() }).nullable(),
        groups: z.array(
            z.object({
                id: IdSchema,
                name: z.string(),
                priceMinor: count.nullable(),
                currency: z.string(),
                capacity: count.nullable(),
                unitCount: count
            })
        )
    }),
    moves: z.object({
        reviews: count,
        conversations: count,
        photos: count,
        favorites: count,
        calendars: count,
        calendarExports: count
    }),
    lost: z.object({
        listings: z.array(
            z.object({ id: AccommodationIdSchema, name: z.string(), slug: z.string() })
        ),
        items: z.array(z.string()),
        featureIds: z.array(FeatureIdSchema),
        amenityIds: z.array(AmenityIdSchema)
    }),
    plan: z.object({
        /** `null` means no maximum. */
        maxUnits: count.nullable(),
        unitsInUse: count,
        /** Whether the owner needs a plan that covers units before it is applied. */
        planRequired: z.boolean(),
        units: z.array(
            z.object({
                id: IdSchema,
                groupId: IdSchema,
                name: z.string(),
                status: z.enum(UNIT_STATUSES)
            })
        ),
        storedUnitIds: z.array(IdSchema)
    }),
    notices: z.array(ConversionNoticeSchema),
    impediments: z.array(ConversionImpedimentSchema)
});

/** The preview of a conversion, as the routes answer it. */
export type ConversionPreviewResponse = z.infer<typeof ConversionPreviewSchema>;
