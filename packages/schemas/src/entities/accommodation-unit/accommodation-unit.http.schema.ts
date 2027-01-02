/**
 * What the owner's unit routes receive and answer (HOS-55). Prices travel in pesos both ways:
 * centavos never leave the server.
 *
 * @module entities/accommodation-unit/http
 */
import { z } from 'zod';
import { LimitKeyEnum } from '../../catalog/key-enums.js';
import {
    ACCOMMODATION_FAMILIES,
    AccommodationTypeEnumSchema,
    PriceCurrencyEnumSchema,
    UNIT_NOUNS
} from '../../enums/index.js';
import {
    AccommodationFamilyCreateShape,
    withFamilyCreateRule
} from '../accommodation/accommodation.family-create.schema.js';
import { OccupancyDateSchema } from '../accommodation-occupancy/accommodation-occupancy-date.schema.js';
import { UnitCountSchema, UnitStatusSchema } from './unit.schema.js';
import {
    UnitGroupBedSchema,
    UnitGroupInputBodySchema,
    UnitGroupUpdateBodySchema
} from './unit-group.schema.js';

/** The word the owner uses for the units. */
export const UnitNounSchema = z.enum(UNIT_NOUNS, {
    message: 'zodError.accommodationUnit.noun.invalid'
});

const amenityIdsSchema = z.array(
    z.uuid({ message: 'zodError.accommodationUnitGroup.amenityIds.invalid' }),
    { message: 'zodError.accommodationUnitGroup.amenityIds.invalid' }
);

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

/** Path of a unit group. */
export const UnitGroupHttpParamsSchema = z.object({
    id: z.uuid({ message: 'zodError.common.id.invalidUuid' }),
    groupId: z.uuid({ message: 'zodError.common.id.invalidUuid' })
});

/** Path of a unit. */
export const UnitHttpParamsSchema = z.object({
    id: z.uuid({ message: 'zodError.common.id.invalidUuid' }),
    unitId: z.uuid({ message: 'zodError.common.id.invalidUuid' })
});

/** Body of `PUT /unit-noun`. */
export const UnitNounHttpBodySchema = z.object({ unitNoun: UnitNounSchema }).strict();
export type UnitNounHttpBody = z.infer<typeof UnitNounHttpBodySchema>;

/**
 * Body of `PUT /family`: what the listing becomes. A complex or hotel needs the word for its units
 * and a common listing rejects it, as on creation.
 */
export const AccommodationFamilyHttpBodySchema = withFamilyCreateRule({
    schema: z
        .object({
            family: z.enum(ACCOMMODATION_FAMILIES),
            type: AccommodationTypeEnumSchema,
            unitNoun: AccommodationFamilyCreateShape.unitNoun,
            /** Omitted between a complex and a hotel, the saved one stays. */
            plannedUnitCount: AccommodationFamilyCreateShape.plannedUnitCount,
            /** The owner accepts losing the units when it becomes a common listing. */
            confirmDiscard: z.boolean().optional()
        })
        .strict(),
    derivedFields: []
});
export type AccommodationFamilyHttpBody = z.infer<typeof AccommodationFamilyHttpBodySchema>;

/** Body of `POST /unit-groups`: the group, how many units it has and what each one has. */
export const UnitGroupCreateHttpBodySchema = UnitGroupInputBodySchema.safeExtend({
    amenityIds: amenityIdsSchema.default([])
});
export type UnitGroupCreateHttpBody = z.output<typeof UnitGroupCreateHttpBodySchema>;

/** Body of `PATCH /unit-groups/:groupId`: what changes, and the `version` it was read with. */
export const UnitGroupPatchHttpBodySchema = UnitGroupUpdateBodySchema.safeExtend({
    amenityIds: amenityIdsSchema.optional()
});
export type UnitGroupPatchHttpBody = z.output<typeof UnitGroupPatchHttpBodySchema>;

/** Body of `PUT /unit-groups/order`, and its answer: every live group, once, in order. */
export const UnitGroupOrderHttpSchema = z
    .object({
        groupIds: z.array(z.uuid({ message: 'zodError.accommodationUnitGroup.groupIds.invalid' }), {
            message: 'zodError.accommodationUnitGroup.groupIds.invalid'
        })
    })
    .strict();
export type UnitGroupOrderHttp = z.infer<typeof UnitGroupOrderHttpSchema>;

/** Body of `POST /unit-groups/:groupId/units`. */
export const UnitAddHttpBodySchema = z.object({ count: UnitCountSchema }).strict();
export type UnitAddHttpBody = z.infer<typeof UnitAddHttpBodySchema>;

/** How many units a request may name: the most a listing may have. */
export const MAX_NAMED_UNITS = 300;

const unitIdsSchema = z
    .array(
        // Lower case, so the same unit written in two ways is still a repetition.
        z.uuid({ message: 'zodError.accommodationUnit.unitIds.invalid' }).toLowerCase(),
        { message: 'zodError.accommodationUnit.unitIds.invalid' }
    )
    .max(MAX_NAMED_UNITS, { message: 'zodError.accommodationUnit.unitIds.max' })
    .refine((ids) => new Set(ids).size === ids.length, {
        message: 'zodError.accommodationUnit.unitIds.repeated'
    });

/**
 * Optional body of `POST /publish`: the units of a complex or hotel that go out. Without it the
 * server chooses, and a common listing does not take it.
 */
export const AccommodationPublishHttpBodySchema = z
    .object({
        unitIds: unitIdsSchema
            .min(1, { message: 'zodError.accommodationUnit.unitIds.min' })
            .optional()
    })
    .strict();
export type AccommodationPublishHttpBody = z.output<typeof AccommodationPublishHttpBodySchema>;

/** Body of `POST /units/visibility`: the units to publish and the ones to hide, as one change. */
export const UnitVisibilityHttpBodySchema = z
    .object({ publish: unitIdsSchema, hide: unitIdsSchema })
    .strict()
    .superRefine(({ publish, hide }, ctx) => {
        const named = [...publish, ...hide];
        const refuse = (message: string) =>
            ctx.addIssue({ code: 'custom', path: ['publish'], message });
        if (named.length === 0) refuse('zodError.accommodationUnit.unitIds.min');
        if (hide.some((id) => publish.includes(id)))
            refuse('zodError.accommodationUnit.unitIds.repeated');
    });
export type UnitVisibilityHttpBody = z.output<typeof UnitVisibilityHttpBodySchema>;

// ---------------------------------------------------------------------------
// Answers
// ---------------------------------------------------------------------------

/** A unit, as its owner sees it. */
export const OwnerUnitSchema = z.object({
    id: z.uuid(),
    unitGroupId: z.uuid(),
    name: z.string(),
    status: UnitStatusSchema,
    outOfService: z.boolean(),
    sortOrder: z.number().int()
});
export type OwnerUnit = z.infer<typeof OwnerUnitSchema>;

/** A unit group, as its owner sees it. */
export const OwnerUnitGroupSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    description: z.string().nullable(),
    saleMode: UnitGroupInputBodySchema.shape.saleMode.unwrap(),
    bathroomKind: UnitGroupInputBodySchema.shape.bathroomKind.unwrap(),
    /** In pesos. `null` while the owner has not set it. */
    price: z.number().nullable(),
    currency: PriceCurrencyEnumSchema,
    capacity: z.number().int().nullable(),
    bedrooms: z.number().int().nullable(),
    bathrooms: z.number().int().nullable(),
    beds: z.array(UnitGroupBedSchema),
    areaM2: z.number().int().nullable(),
    sortOrder: z.number().int(),
    /** Sent back when editing, so a stale tab cannot overwrite a newer save. */
    version: z.number().int(),
    /** What each unit has for itself. The amenities of the whole listing are not here. */
    amenityIds: z.array(z.uuid())
});
export type OwnerUnitGroup = z.infer<typeof OwnerUnitGroupSchema>;

/** A unit group with its units, in the owner's order. */
export const OwnerUnitGroupWithUnitsSchema = OwnerUnitGroupSchema.extend({
    units: z.array(OwnerUnitSchema)
});
export type OwnerUnitGroupWithUnits = z.infer<typeof OwnerUnitGroupWithUnitsSchema>;

/** Answer of `POST /unit-groups/:groupId/units`: only the new units. */
export const OwnerUnitsAddedSchema = z.object({ units: z.array(OwnerUnitSchema) });

/** Answer of `PUT /family`: what the listing is now. Its class may have moved its address. */
export const OwnerAccommodationFamilySchema = z.object({
    family: z.enum(ACCOMMODATION_FAMILIES),
    type: AccommodationTypeEnumSchema,
    unitNoun: UnitNounSchema.nullable(),
    plannedUnitCount: z.number().int().nullable(),
    slug: z.string()
});
export type OwnerAccommodationFamily = z.infer<typeof OwnerAccommodationFamilySchema>;

/** How much of the plan the owner uses, among all their listings of the same family. */
export const OwnerUnitUsageSchema = z.object({
    limitKey: z.enum([LimitKeyEnum.MAX_COMPLEX_UNITS, LimitKeyEnum.MAX_HOTEL_ROOMS]),
    published: z.number().int().min(0),
    /** `null` when the plan has no maximum; `0` when it does not include the family. */
    max: z.number().int().min(0).nullable()
});
export type OwnerUnitUsage = z.infer<typeof OwnerUnitUsageSchema>;

/** What a unit group may still need before its units can be published. */
export const UNIT_GROUP_MISSING_VALUES = [
    'name',
    'price',
    'capacity',
    'bedrooms',
    'bathrooms',
    'photo'
] as const;

/** A unit group as `GET /units` lists it: with its units, its cover and what it still needs. */
export const OwnerListedUnitGroupSchema = OwnerUnitGroupWithUnitsSchema.extend({
    /** Address of its first visible photo. `null` when it has none. */
    coverUrl: z.string().nullable(),
    /** What keeps its units from being published, in the order the owner meets it. */
    missing: z.array(z.enum(UNIT_GROUP_MISSING_VALUES))
});
export type OwnerListedUnitGroup = z.infer<typeof OwnerListedUnitGroupSchema>;

/** Answer of `GET /units`. */
export const OwnerUnitsSchema = z.object({
    unitNoun: UnitNounSchema,
    /** How many the owner said they have when they created the listing. */
    plannedUnitCount: z.number().int().nullable(),
    groups: z.array(OwnerListedUnitGroupSchema),
    usage: OwnerUnitUsageSchema
});
export type OwnerUnits = z.infer<typeof OwnerUnitsSchema>;

/** Answer of `POST /units/visibility`: the units as they were left, as `GET /units` tells them. */
export const OwnerUnitVisibilitySchema = OwnerUnitsSchema.pick({ groups: true, usage: true });
export type OwnerUnitVisibility = z.infer<typeof OwnerUnitVisibilitySchema>;

/** Days that `GET /units/stats` covers, today included: the only period there is for now. */
export const UNIT_STATS_WINDOW_DAYS = 30;

/** Query of `GET /units/stats`. */
export const UnitStatsQuerySchema = z.object({
    days: z.coerce.number().pipe(z.literal(UNIT_STATS_WINDOW_DAYS)).default(UNIT_STATS_WINDOW_DAYS)
});
export type UnitStatsQuery = z.output<typeof UnitStatsQuerySchema>;

/** Occupied nights over possible nights, 0 to 100 with one decimal; `null` without possible nights. */
const OccupancyPctSchema = z.number().min(0).max(100).nullable();

/** What happened with one unit group in the period. */
export const OwnerUnitGroupStatsSchema = z.object({
    groupId: z.uuid(),
    name: z.string(),
    /** Times its photos or its inquiry were opened, one per visitor and day. */
    opened: z.number().int().min(0),
    /** Inquiries that name it. One that names two groups counts in both. */
    inquiries: z.number().int().min(0),
    /** WhatsApp clicks that came from it. */
    whatsappClicks: z.number().int().min(0),
    /** Nights occupied, its units added up. */
    occupiedNights: z.number().int().min(0),
    /** Nights in which its units existed since they were first published. */
    possibleNights: z.number().int().min(0),
    occupancyPct: OccupancyPctSchema
});
export type OwnerUnitGroupStats = z.infer<typeof OwnerUnitGroupStatsSchema>;

/**
 * Answer of `GET /units/stats`. The totals are of the whole listing and NOT the sum of the rows:
 * an inquiry for two groups is one, and a deleted group has no row but still counts.
 */
export const OwnerUnitStatsSchema = z.object({
    /** First day, `YYYY-MM-DD`, in Argentina. */
    from: OccupancyDateSchema,
    /** Last day, inclusive: today in Argentina. */
    to: OccupancyDateSchema,
    unitNoun: UnitNounSchema,
    totals: z.object({
        /** Every inquiry to the listing, `generalInquiries` included. */
        inquiries: z.number().int().min(0),
        /** Every WhatsApp click of the listing, the ones outside any group included. */
        whatsappClicks: z.number().int().min(0),
        occupancyPct: OccupancyPctSchema
    }),
    /** Inquiries that name no group. They are in no row. */
    generalInquiries: z.number().int().min(0),
    /** Every live group, in the owner's order, also with zeros. */
    groups: z.array(OwnerUnitGroupStatsSchema)
});
export type OwnerUnitStats = z.infer<typeof OwnerUnitStatsSchema>;

/** Longest stay the public availability read accepts, in nights. */
export const MAX_UNIT_AVAILABILITY_NIGHTS = 366;

/** Stay of `GET /public/accommodations/:id/unit-availability`: half-open `[checkIn, checkOut)`. */
export const UnitAvailabilityQuerySchema = z
    .object({ checkIn: OccupancyDateSchema, checkOut: OccupancyDateSchema })
    .superRefine(({ checkIn, checkOut }, ctx) => {
        const nights = (Date.parse(checkOut) - Date.parse(checkIn)) / 86_400_000;
        if (nights < 1 || nights > MAX_UNIT_AVAILABILITY_NIGHTS) {
            ctx.addIssue({
                code: 'custom',
                path: ['checkOut'],
                message: `checkOut must be 1 to ${MAX_UNIT_AVAILABILITY_NIGHTS} nights after checkIn`
            });
        }
    });

/** Public availability reveals only the group identifier and its free unit count. */
export const PublicUnitAvailabilitySchema = z
    .object({
        groups: z.array(z.object({ id: z.uuid(), freeCount: z.number().int().min(0) }).strict())
    })
    .strict();
export type PublicUnitAvailability = z.infer<typeof PublicUnitAvailabilitySchema>;
