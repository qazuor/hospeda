/**
 * The example data of the multi-unit listings (HOS-55): one complex, one hotel and one hostel,
 * each owned by its own test user. Demo data only: it never reaches a live environment.
 *
 * @module test-users/unitListings.schema
 */
import {
    AccommodationTypeEnum,
    BED_KINDS,
    COMMON_AREA_KINDS,
    UNIT_BATHROOM_KINDS,
    UNIT_NOUNS,
    UNIT_SALE_MODES
} from '@repo/schemas';
import { z } from 'zod';
import raw from '../data/accommodationUnits/example-unit-listings.json' with { type: 'json' };

/** A unit named by its group and its position in it, from 1. */
const UnitRefSchema = z.object({ group: z.string().min(1), unit: z.number().int().min(1) });

const GroupSchema = z.object({
    key: z.string().min(1),
    name: z.string().min(1).max(80),
    description: z.string().max(1000),
    saleMode: z.enum(UNIT_SALE_MODES),
    bathroomKind: z.enum(UNIT_BATHROOM_KINDS),
    priceMinor: z.number().int().positive(),
    capacity: z.number().int().min(1),
    bedrooms: z.number().int().min(0),
    bathrooms: z.number().int().min(0),
    beds: z.array(z.object({ kind: z.enum(BED_KINDS), count: z.number().int().min(1) })),
    areaM2: z.number().int().positive().optional(),
    unitCount: z.number().int().min(1),
    /** Amenities each unit of the group has for itself. */
    amenities: z.array(z.string().min(1)),
    /** None leaves the group incomplete, and its units in draft. */
    photos: z.array(z.object({ url: z.url(), caption: z.string().min(3).max(100) }))
});

const ListingSchema = z
    .object({
        key: z.string().min(1),
        ownerEmail: z.email().endsWith('@local.test'),
        slug: z.string().min(3),
        family: z.enum(['COMPLEX', 'HOTEL']),
        type: z.enum(AccommodationTypeEnum),
        unitNoun: z.enum(UNIT_NOUNS),
        name: z.string().min(3),
        street: z.string().min(1),
        number: z.string().min(1),
        summary: z.string().min(10),
        description: z.string().min(30),
        /** Amenities of the whole listing. */
        amenities: z.array(z.string().min(1)),
        groups: z.array(GroupSchema).min(1),
        commonAreas: z.array(
            z.object({
                kind: z.enum(COMMON_AREA_KINDS),
                name: z.string().min(1).max(80),
                description: z.string().max(500),
                schedule: z.string().max(120).optional(),
                isPaidExtra: z.boolean()
            })
        ),
        outOfService: z.array(UnitRefSchema),
        stored: z.array(UnitRefSchema),
        /** Blocked nights, counted from the day the seed runs. */
        occupancy: z.array(
            z.object({
                units: z.array(UnitRefSchema).min(1),
                startsInDays: z.number().int().min(1),
                nights: z.number().int().min(1),
                note: z.string().min(1)
            })
        )
    })
    .superRefine((listing, ctx) => {
        const refs = [
            ...listing.outOfService,
            ...listing.stored,
            ...listing.occupancy.flatMap(({ units }) => units)
        ];
        for (const ref of refs) {
            const group = listing.groups.find(({ key }) => key === ref.group);
            if (!group || ref.unit > group.unitCount) {
                ctx.addIssue({
                    code: 'custom',
                    message: `Unknown unit ${ref.group}#${ref.unit} in ${listing.key}`
                });
            }
        }
    });

/** Schema of `data/accommodationUnits/example-unit-listings.json`. */
export const UnitListingsFileSchema = z.object({ listings: z.array(ListingSchema) });

/** One example listing with units. */
export type UnitListingData = z.infer<typeof ListingSchema>;

/** The example listings, validated when the module loads. */
export const EXAMPLE_UNIT_LISTINGS: readonly UnitListingData[] =
    UnitListingsFileSchema.parse(raw).listings;

/** The test users that own a listing with units, and therefore no common one. */
export const UNIT_LISTING_OWNER_EMAILS: ReadonlySet<string> = new Set(
    EXAMPLE_UNIT_LISTINGS.map(({ ownerEmail }) => ownerEmail)
);
