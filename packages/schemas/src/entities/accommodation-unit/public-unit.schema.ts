/**
 * What the public detail of a listing says about its units and common areas (HOS-55).
 *
 * Every shape is a closed list. No unit ids, names, notes or calendars, no planned, stored or draft
 * counts, and no moderation, archive or storage data of a photo. These are READ shapes: they check
 * type and presence, and leave the content bounds to the write schemas, because the answer fails
 * closed when a saved value does not match.
 *
 * @module entities/accommodation-unit/public-unit
 */
import { z } from 'zod';
import { I18nTextSchema } from '../../common/i18n.schema.js';
import { ImageAttributionSchema } from '../../common/media.schema.js';
import {
    BED_KINDS,
    COMMON_AREA_KINDS,
    PriceCurrencyEnumSchema,
    UNIT_BATHROOM_KINDS,
    UNIT_SALE_MODES
} from '../../enums/index.js';

/** A photo of a unit group or of a common area. The first one of a list is its cover. */
export const PublicUnitPhotoSchema = z.object({
    url: z.string(),
    caption: z.string().nullable(),
    description: z.string().nullable(),
    alt: z.string().nullable(),
    attribution: ImageAttributionSchema.nullable()
});
export type PublicUnitPhoto = z.infer<typeof PublicUnitPhotoSchema>;

/** An amenity every unit of a group has. `slug` is its i18n key, as in the listing's own ones. */
export const PublicUnitGroupAmenitySchema = z.object({
    amenityId: z.uuid(),
    slug: z.string(),
    icon: z.string().nullable()
});
export type PublicUnitGroupAmenity = z.infer<typeof PublicUnitGroupAmenitySchema>;

/** A group of identical units with at least one operative unit. */
export const PublicUnitGroupSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    nameI18n: I18nTextSchema.nullable(),
    description: z.string().nullable(),
    descriptionI18n: I18nTextSchema.nullable(),
    saleMode: z.enum(UNIT_SALE_MODES),
    /** Pesos (or dollars) per night, per unit or per bed according to `saleMode`. */
    price: z.number().nullable(),
    currency: PriceCurrencyEnumSchema,
    /** People per unit; the number of beds when `saleMode` is `BED`. */
    capacity: z.number().int().nullable(),
    bedrooms: z.number().int().nullable(),
    /** Own bathrooms: 0 when `bathroomKind` is `SHARED`. */
    bathrooms: z.number().int().nullable(),
    bathroomKind: z.enum(UNIT_BATHROOM_KINDS),
    beds: z.array(z.object({ kind: z.enum(BED_KINDS), count: z.number().int() })),
    areaM2: z.number().int().nullable(),
    /**
     * Units published and in service, or the ones a draft would publish in its preview. The only
     * count of the group that is public.
     */
    operativeCount: z.number().int().positive(),
    amenities: z.array(PublicUnitGroupAmenitySchema),
    photos: z.array(PublicUnitPhotoSchema)
});
export type PublicUnitGroup = z.infer<typeof PublicUnitGroupSchema>;

/** A space all the guests of a complex or hotel share. */
export const PublicCommonAreaSchema = z.object({
    id: z.uuid(),
    kind: z.enum(COMMON_AREA_KINDS),
    name: z.string(),
    nameI18n: I18nTextSchema.nullable(),
    description: z.string().nullable(),
    descriptionI18n: I18nTextSchema.nullable(),
    schedule: z.string().nullable(),
    isPaidExtra: z.boolean(),
    photos: z.array(PublicUnitPhotoSchema)
});
export type PublicCommonArea = z.infer<typeof PublicCommonAreaSchema>;
