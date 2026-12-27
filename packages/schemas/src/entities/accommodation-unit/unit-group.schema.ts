/**
 * Unit group schemas (HOS-55).
 *
 * A group describes identical units: name, price, capacity, rooms, beds and
 * surface. Price and capacity are optional so a group may be saved incomplete;
 * publishing requires them, elsewhere.
 *
 * @module entities/accommodation-unit/unit-group
 */
import { z } from 'zod';
import {
    BED_KINDS,
    PriceCurrencyEnum,
    PriceCurrencyEnumSchema,
    UNIT_BATHROOM_KINDS,
    UNIT_SALE_MODES,
    type UnitBathroomKind
} from '../../enums/index.js';
import { UnitCountSchema } from './unit.schema.js';

// ---------------------------------------------------------------------------
// Price: pesos in, integer centavos out
// ---------------------------------------------------------------------------

/**
 * The largest amount of centavos a group may hold: the exact maximum of a
 * PostgreSQL `integer`. A group price above this cannot be stored.
 */
export const UNIT_GROUP_MAX_PRICE_MINOR = 2_147_483_647;

/**
 * The largest surface a group may declare: the exact maximum of a PostgreSQL
 * `smallint` (`area_m2` column). Above it the value passes the schema but
 * overflows the column.
 */
export const UNIT_GROUP_MAX_AREA_M2 = 32_767;

/**
 * Converts a major-unit amount (pesos) to integer minor units (centavos),
 * rounding to the nearest cent.
 *
 * Rounding is required because floating point makes `19.99 * 100` land just
 * under `1999`; `Math.round` recovers the exact centavos. The decimal-count
 * validation happens on the schema, never on this raw product.
 *
 * @param pesos - A major-unit amount (already positive with at most 2 decimals).
 * @returns The exact integer centavos.
 * @throws {RangeError} When the amount exceeds a safe integer in centavos.
 */
export function pesosToMinor(pesos: number): number {
    const minor = Math.round(pesos * 100);
    if (!Number.isSafeInteger(minor)) {
        throw new RangeError(`pesosToMinor: ${pesos} exceeds safe minor units`);
    }
    return minor;
}

/** Whether a number carries at most two decimal places. */
function hasAtMostTwoDecimals(value: number): boolean {
    return Math.round(value * 100) / 100 === value;
}

// ---------------------------------------------------------------------------
// Bed entry
// ---------------------------------------------------------------------------

/** One bed line of a group: a kind and how many of it. */
export const UnitGroupBedSchema = z
    .object({
        kind: z.enum(BED_KINDS, { message: 'zodError.accommodationUnitGroup.beds.kind' }),
        count: z
            .number({ message: 'zodError.accommodationUnitGroup.beds.count' })
            .int({ message: 'zodError.accommodationUnitGroup.beds.count' })
            .min(1, { message: 'zodError.accommodationUnitGroup.beds.count' })
    })
    .strict();
export type UnitGroupBed = z.infer<typeof UnitGroupBedSchema>;

// ---------------------------------------------------------------------------
// Shared field schemas (create and edit reuse the exact same rules)
// ---------------------------------------------------------------------------

/**
 * Price in pesos, above 0, at most two decimals, small enough that its
 * centavos fit a PostgreSQL `integer`. The last rule compares the rounded
 * product instead of calling `pesosToMinor`, so a huge value (e.g. `1e300`)
 * is rejected as an issue instead of throwing `RangeError`.
 */
const unitGroupPriceSchema = z
    .number({ message: 'zodError.accommodationUnitGroup.price.invalid' })
    .positive({ message: 'zodError.accommodationUnitGroup.price.positive' })
    .refine(hasAtMostTwoDecimals, {
        message: 'zodError.accommodationUnitGroup.price.decimals'
    })
    .refine((value) => Math.round(value * 100) <= UNIT_GROUP_MAX_PRICE_MINOR, {
        message: 'zodError.accommodationUnitGroup.price.max'
    });

/** Group name, no leading/trailing spaces, 1 to 80. */
const unitGroupNameSchema = z
    .string({ message: 'zodError.accommodationUnitGroup.name.invalid' })
    .trim()
    .min(1, { message: 'zodError.accommodationUnitGroup.name.min' })
    .max(80, { message: 'zodError.accommodationUnitGroup.name.max' });

/** Detail, up to 1000. */
const unitGroupDescriptionSchema = z
    .string({ message: 'zodError.accommodationUnitGroup.description.invalid' })
    .trim()
    .max(1000, { message: 'zodError.accommodationUnitGroup.description.max' });

const unitGroupSaleModeSchema = z.enum(UNIT_SALE_MODES, {
    message: 'zodError.accommodationUnitGroup.saleMode.invalid'
});

const unitGroupBathroomKindSchema = z.enum(UNIT_BATHROOM_KINDS, {
    message: 'zodError.accommodationUnitGroup.bathroomKind.invalid'
});

/** People per unit, 1 to 100. */
const unitGroupCapacitySchema = z
    .number({ message: 'zodError.accommodationUnitGroup.capacity.invalid' })
    .int({ message: 'zodError.accommodationUnitGroup.capacity.invalid' })
    .min(1, { message: 'zodError.accommodationUnitGroup.capacity.min' })
    .max(100, { message: 'zodError.accommodationUnitGroup.capacity.max' });

/** Bedrooms, 0 to 50. */
const unitGroupBedroomsSchema = z
    .number({ message: 'zodError.accommodationUnitGroup.bedrooms.invalid' })
    .int({ message: 'zodError.accommodationUnitGroup.bedrooms.invalid' })
    .min(0, { message: 'zodError.accommodationUnitGroup.bedrooms.min' })
    .max(50, { message: 'zodError.accommodationUnitGroup.bedrooms.max' });

/** Own bathrooms, 0 to 50. */
const unitGroupBathroomsSchema = z
    .number({ message: 'zodError.accommodationUnitGroup.bathrooms.invalid' })
    .int({ message: 'zodError.accommodationUnitGroup.bathrooms.invalid' })
    .min(0, { message: 'zodError.accommodationUnitGroup.bathrooms.min' })
    .max(50, { message: 'zodError.accommodationUnitGroup.bathrooms.max' });

/** Surface in m², above 0, up to `smallint` max. */
const unitGroupAreaSchema = z
    .number({ message: 'zodError.accommodationUnitGroup.areaM2.invalid' })
    .int({ message: 'zodError.accommodationUnitGroup.areaM2.invalid' })
    .positive({ message: 'zodError.accommodationUnitGroup.areaM2.min' })
    .max(UNIT_GROUP_MAX_AREA_M2, { message: 'zodError.accommodationUnitGroup.areaM2.max' });

/** Refuses a group with a shared bathroom that declares bathrooms of its own. */
function refineSharedBathroom(
    value: { bathroomKind?: UnitBathroomKind; bathrooms?: number | null },
    ctx: z.RefinementCtx
): void {
    if (value.bathroomKind === 'SHARED' && value.bathrooms !== undefined && value.bathrooms !== 0) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['bathrooms'],
            message: 'zodError.accommodationUnitGroup.bathrooms.shared'
        });
    }
}

// ---------------------------------------------------------------------------
// Group create input (alta)
// ---------------------------------------------------------------------------

/**
 * A group as an HTTP client sends it on creation: the rules of {@link UnitGroupInputSchema} with
 * the price still in pesos. A route hands its handler the PARSED body and the service parses again,
 * so the body schema must not convert.
 */
export const UnitGroupInputBodySchema = z
    .object({
        /** Group name, no leading/trailing spaces, 1 to 80. */
        name: unitGroupNameSchema,
        /** Optional detail, up to 1000. */
        description: unitGroupDescriptionSchema.optional(),
        /** Whole unit or one bed at a time. Defaults to `UNIT`. */
        saleMode: unitGroupSaleModeSchema.default('UNIT'),
        /** Own bathroom or shared. Defaults to `PRIVATE`. */
        bathroomKind: unitGroupBathroomKindSchema.default('PRIVATE'),
        /** Price in pesos, above 0, at most 2 decimals. */
        price: unitGroupPriceSchema.optional(),
        /** Currency, defaults to `ARS`. */
        currency: PriceCurrencyEnumSchema.default(PriceCurrencyEnum.ARS),
        /** People per unit, 1 to 100. */
        capacity: unitGroupCapacitySchema.optional(),
        /** Bedrooms, 0 to 50. */
        bedrooms: unitGroupBedroomsSchema.optional(),
        /** Own bathrooms, 0 to 50. */
        bathrooms: unitGroupBathroomsSchema.optional(),
        /** Beds, defaults to none. */
        beds: z.array(UnitGroupBedSchema).default([]),
        /** Surface in m², above 0, up to `smallint` max. */
        areaM2: unitGroupAreaSchema.optional(),
        /** How many units to create with this group, 1 to 50. */
        unitCount: UnitCountSchema
    })
    .strict()
    .superRefine(refineSharedBathroom);

/**
 * A group as the owner submits it on creation.
 *
 * `price` is entered in pesos and carried out as integer `priceMinor`
 * (centavos). `status` is not part of the group. With `bathroomKind: 'SHARED'`
 * the group cannot declare its own bathrooms. Whether `BED` is allowed at all
 * belongs to the service, which knows the listing's family.
 */
export const UnitGroupInputSchema = UnitGroupInputBodySchema.transform(({ price, ...rest }) => ({
    ...rest,
    priceMinor: price === undefined ? undefined : pesosToMinor(price)
}));

export type UnitGroupInput = z.input<typeof UnitGroupInputSchema>;
export type UnitGroupOutput = z.output<typeof UnitGroupInputSchema>;

// ---------------------------------------------------------------------------
// Group edit input (edición)
// ---------------------------------------------------------------------------

/** An edit as an HTTP client sends it: {@link UnitGroupUpdateSchema} with the price in pesos. */
export const UnitGroupUpdateBodySchema = z
    .object({
        name: unitGroupNameSchema.optional(),
        description: unitGroupDescriptionSchema.nullish(),
        saleMode: unitGroupSaleModeSchema.optional(),
        bathroomKind: unitGroupBathroomKindSchema.optional(),
        price: unitGroupPriceSchema.nullish(),
        currency: PriceCurrencyEnumSchema.optional(),
        capacity: unitGroupCapacitySchema.nullish(),
        bedrooms: unitGroupBedroomsSchema.nullish(),
        bathrooms: unitGroupBathroomsSchema.nullish(),
        beds: z.array(UnitGroupBedSchema).optional(),
        areaM2: unitGroupAreaSchema.nullish(),
        version: z
            .number({ message: 'zodError.accommodationUnitGroup.version.invalid' })
            .int({ message: 'zodError.accommodationUnitGroup.version.invalid' })
            .positive({ message: 'zodError.accommodationUnitGroup.version.invalid' })
    })
    .strict()
    .superRefine(refineSharedBathroom);

/**
 * A group as the owner edits it: every field optional, plus the `version` the
 * client read, for optimistic-concurrency control (AC-2.11).
 *
 * No `.default()` is applied, so an empty PATCH (`{ version }`) yields no
 * filled-in fields and cannot overwrite saved values with defaults. `unitCount`
 * is create-only and is absent here. When `price` is present it becomes integer
 * `priceMinor`; when absent `priceMinor` is `undefined`.
 *
 * Fields whose column accepts NULL are `.nullish()`: `null` clears the saved
 * value, `undefined` leaves it untouched. Fields whose column is `NOT NULL`
 * (`name`, `saleMode`, `currency`, `bathroomKind`, `beds`) reject `null`.
 */
export const UnitGroupUpdateSchema = UnitGroupUpdateBodySchema.transform(({ price, ...rest }) => ({
    ...rest,
    priceMinor: price === undefined || price === null ? price : pesosToMinor(price)
}));

export type UnitGroupUpdateInput = z.input<typeof UnitGroupUpdateSchema>;
export type UnitGroupUpdateOutput = z.output<typeof UnitGroupUpdateSchema>;
