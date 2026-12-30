/**
 * The plan of a conversion (HOS-55, U13.6): what happens to each listing, unit, amenity and photo
 * when several listings, or one, become a complex or hotel.
 *
 * This schema checks what the plan says by itself: no repeated ids, and every reference inside the
 * plan resolves. That its listings, photos and amenities belong to the conversion needs the
 * database rows, so the service checks it.
 *
 * @module entities/accommodation-conversion/conversion-plan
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
import {
    UNIT_BATHROOM_KINDS,
    UNIT_NOUNS,
    UNIT_SALE_MODES
} from '../../enums/accommodation-unit.enum.js';
import { PriceCurrencyEnumSchema } from '../../enums/currency.schema.js';
import { ACCOMMODATION_TYPES_BY_FAMILY } from '../accommodation/accommodation-types-by-family.js';
import { UnitNameSchema } from '../accommodation-unit/unit.schema.js';
import {
    UNIT_GROUP_MAX_AREA_M2,
    UNIT_GROUP_MAX_PRICE_MINOR,
    UnitGroupBedSchema
} from '../accommodation-unit/unit-group.schema.js';

/** An amount in minor units (centavos) that a group can store. */
const PriceMinorSchema = z.number().int().positive().max(UNIT_GROUP_MAX_PRICE_MINOR);

/** Which listing each text of the resulting listing comes from. */
export const ConversionPlanTextsSchema = z
    .object({
        name: AccommodationIdSchema,
        summary: AccommodationIdSchema,
        description: AccommodationIdSchema
    })
    .strict();

/**
 * One group of identical units. `sourceListingId` is the listing its data was taken from. A value
 * that is not known is `null`, and the group stays incomplete.
 */
export const ConversionPlanGroupSchema = z
    .object({
        id: IdSchema,
        sourceListingId: AccommodationIdSchema,
        name: z.string().trim().min(1).max(80),
        saleMode: z.enum(UNIT_SALE_MODES),
        priceMinor: PriceMinorSchema.nullable(),
        currency: PriceCurrencyEnumSchema,
        capacity: z.number().int().min(1).max(100).nullable(),
        bedrooms: z.number().int().min(0).max(50).nullable(),
        bathrooms: z.number().int().min(0).max(50).nullable(),
        bathroomKind: z.enum(UNIT_BATHROOM_KINDS),
        beds: z.array(UnitGroupBedSchema),
        areaM2: z.number().int().positive().max(UNIT_GROUP_MAX_AREA_M2).nullable()
    })
    .strict();

/** One group of a conversion plan. */
export type ConversionPlanGroup = z.infer<typeof ConversionPlanGroupSchema>;

/**
 * One real unit. `id` is the id the unit will have, so the order that decides which units a plan
 * covers is already settled in the preview. `sourceListingId` is `null` for a unit the admin adds.
 */
export const ConversionPlanUnitSchema = z
    .object({
        id: IdSchema,
        groupId: IdSchema,
        name: UnitNameSchema,
        sourceListingId: AccommodationIdSchema.nullable()
    })
    .strict();

/** One unit of a conversion plan. */
export type ConversionPlanUnit = z.infer<typeof ConversionPlanUnitSchema>;

/** An amenity of the whole listing (`ALL`), or of the units of some groups (`UNIT`). */
export const ConversionPlanAmenitySchema = z.discriminatedUnion('scope', [
    z.object({ scope: z.literal('ALL'), amenityId: AmenityIdSchema }).strict(),
    z
        .object({
            scope: z.literal('UNIT'),
            amenityId: AmenityIdSchema,
            groupIds: z.array(IdSchema).min(1)
        })
        .strict()
]);

/** One amenity of a conversion plan. */
export type ConversionPlanAmenity = z.infer<typeof ConversionPlanAmenitySchema>;

/** Where a photo goes: the general gallery, one group, or archived. */
export const ConversionPlanPhotoSchema = z.discriminatedUnion('destination', [
    z.object({ destination: z.literal('GENERAL'), photoId: AccommodationMediaIdSchema }).strict(),
    z
        .object({
            destination: z.literal('GROUP'),
            photoId: AccommodationMediaIdSchema,
            groupId: IdSchema
        })
        .strict(),
    z.object({ destination: z.literal('ARCHIVED'), photoId: AccommodationMediaIdSchema }).strict()
]);

/** One photo of a conversion plan. */
export type ConversionPlanPhoto = z.infer<typeof ConversionPlanPhotoSchema>;

/** The real address of a listing whose own is wrong. Only compared, never written to the listing. */
export const ConversionPlanVerifiedAddressSchema = z
    .object({
        listingId: AccommodationIdSchema,
        street: z.string().trim().min(2).max(50),
        number: z.string().trim().min(1).max(10),
        destinationId: DestinationIdSchema,
        reason: z.string().trim().min(1).max(500)
    })
    .strict();

/** The price of a listing in the common currency, typed by the admin. */
export const ConversionPlanPriceCorrectionSchema = z
    .object({
        listingId: AccommodationIdSchema,
        priceMinor: PriceMinorSchema,
        currency: PriceCurrencyEnumSchema,
        reason: z.string().trim().min(1).max(500)
    })
    .strict();

/** The key under which the database compares unit names: no outer spaces and no case. */
const comparableName = (name: string): string => name.trim().toLowerCase();

/** Adds an issue on every value already seen before it in the list. */
function rejectRepeated(
    ctx: z.RefinementCtx,
    values: readonly string[],
    path: (index: number) => (string | number)[]
): void {
    const seen = new Set<string>();
    values.forEach((value, index) => {
        if (seen.has(value)) {
            ctx.addIssue({ code: 'custom', path: path(index), message: 'Repeated in the plan.' });
        }
        seen.add(value);
    });
}

/** The plan of a conversion. The order of `groups` and of `units` is the one they are shown in. */
export const ConversionPlanSchema = z
    .object({
        family: z.enum(ACCOMMODATION_CONVERSION_TARGET_FAMILIES),
        type: AccommodationTypeEnumSchema,
        unitNoun: z.enum(UNIT_NOUNS),
        texts: ConversionPlanTextsSchema,
        /** The new groups. None when every origin joins a group the target already has. */
        groups: z.array(ConversionPlanGroupSchema),
        /**
         * Groups the target already has that receive an origin. Only of a target that already is a
         * complex or hotel; whether they are its own needs the database.
         */
        existingGroupIds: z.array(IdSchema).optional(),
        units: z.array(ConversionPlanUnitSchema).min(1),
        amenities: z.array(ConversionPlanAmenitySchema),
        /**
         * Features of the origins the admin adds to the listing that stays, which always keeps its
         * own. A feature is a promise about the whole place, so none is added by itself.
         */
        addedFeatureIds: z.array(FeatureIdSchema),
        photos: z.array(ConversionPlanPhotoSchema),
        /** The only cover, one of the general photos. `null` when there is none to choose. */
        coverPhotoId: AccommodationMediaIdSchema.nullable(),
        verifiedAddresses: z.array(ConversionPlanVerifiedAddressSchema),
        priceCorrections: z.array(ConversionPlanPriceCorrectionSchema)
    })
    .strict()
    .superRefine((plan, ctx) => {
        const refuse = (path: (string | number)[], message: string) =>
            ctx.addIssue({ code: 'custom', path, message });

        if (!ACCOMMODATION_TYPES_BY_FAMILY[plan.family].includes(plan.type)) {
            refuse(['type'], 'The class does not belong to the category.');
        }

        const existingGroupIds = plan.existingGroupIds ?? [];
        rejectRepeated(
            ctx,
            plan.groups.map(({ id }) => id),
            (index) => ['groups', index, 'id']
        );
        rejectRepeated(ctx, existingGroupIds, (index) => ['existingGroupIds', index]);
        rejectRepeated(
            ctx,
            plan.units.map(({ id }) => id),
            (index) => ['units', index, 'id']
        );
        rejectRepeated(
            ctx,
            plan.units.map(({ name }) => comparableName(name)),
            (index) => ['units', index, 'name']
        );
        // Two added units share the `null` source, so only the real ones are compared.
        rejectRepeated(
            ctx,
            plan.units.map(({ id, sourceListingId }) => sourceListingId ?? `added:${id}`),
            (index) => ['units', index, 'sourceListingId']
        );
        rejectRepeated(
            ctx,
            plan.amenities.map(({ amenityId }) => amenityId),
            (index) => ['amenities', index, 'amenityId']
        );
        rejectRepeated(ctx, plan.addedFeatureIds, (index) => ['addedFeatureIds', index]);
        rejectRepeated(
            ctx,
            plan.photos.map(({ photoId }) => photoId),
            (index) => ['photos', index, 'photoId']
        );
        for (const key of ['verifiedAddresses', 'priceCorrections'] as const) {
            rejectRepeated(
                ctx,
                plan[key].map(({ listingId }) => listingId),
                (index) => [key, index, 'listingId']
            );
        }

        // Only a new group takes photos and amenities: nothing of an existing one changes.
        const groupIds = new Set(plan.groups.map(({ id }) => id));
        const unitGroupIds = new Set([...groupIds, ...existingGroupIds]);
        existingGroupIds.forEach((groupId, index) => {
            if (groupIds.has(groupId)) {
                refuse(['existingGroupIds', index], 'A new group cannot exist already.');
            }
        });
        plan.groups.forEach((group, index) => {
            const units = plan.units.filter(({ groupId }) => groupId === group.id);
            if (!units.some(({ sourceListingId }) => sourceListingId === group.sourceListingId)) {
                refuse(
                    ['groups', index, 'sourceListingId'],
                    'The data must come from a listing with a unit in the group.'
                );
            }
            if (group.saleMode === 'BED' && plan.family !== 'HOTEL') {
                refuse(['groups', index, 'saleMode'], 'Only a hotel sells by the bed.');
            }
            if (group.bathroomKind === 'SHARED' && group.bathrooms !== 0) {
                refuse(
                    ['groups', index, 'bathrooms'],
                    'A shared-bathroom group cannot declare its own bathrooms.'
                );
            }
        });
        plan.units.forEach(({ groupId }, index) => {
            if (!unitGroupIds.has(groupId)) refuse(['units', index, 'groupId'], 'Unknown group.');
        });
        plan.amenities.forEach((amenity, index) => {
            if (amenity.scope !== 'UNIT') return;
            rejectRepeated(ctx, amenity.groupIds, (position) => [
                'amenities',
                index,
                'groupIds',
                position
            ]);
            amenity.groupIds.forEach((groupId, position) => {
                if (!groupIds.has(groupId)) {
                    refuse(['amenities', index, 'groupIds', position], 'Unknown group.');
                }
            });
        });
        plan.photos.forEach((photo, index) => {
            if (photo.destination === 'GROUP' && !groupIds.has(photo.groupId)) {
                refuse(['photos', index, 'groupId'], 'Unknown group.');
            }
        });
        if (
            plan.coverPhotoId !== null &&
            !plan.photos.some(
                ({ photoId, destination }) =>
                    photoId === plan.coverPhotoId && destination === 'GENERAL'
            )
        ) {
            refuse(['coverPhotoId'], 'The cover must be one of the general photos.');
        }
    });

/** The plan of a conversion. */
export type ConversionPlan = z.infer<typeof ConversionPlanSchema>;
