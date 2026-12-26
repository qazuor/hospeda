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
        kind: z.enum(BED_KINDS),
        count: z.number().int().min(1)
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
    .number()
    .positive()
    .refine(hasAtMostTwoDecimals, {
        message: 'Price must have at most two decimal places.'
    })
    .refine((value) => Math.round(value * 100) <= UNIT_GROUP_MAX_PRICE_MINOR, {
        message: 'Price exceeds the maximum that can be stored.'
    });

// ---------------------------------------------------------------------------
// Group create input (alta)
// ---------------------------------------------------------------------------

/**
 * A group as the owner submits it on creation.
 *
 * `price` is entered in pesos and carried out as integer `priceMinor`
 * (centavos). `status` is not part of the group. With `bathroomKind: 'SHARED'`
 * the group cannot declare its own bathrooms. Whether `BED` is allowed at all
 * belongs to the service, which knows the listing's family.
 */
export const UnitGroupInputSchema = z
    .object({
        /** Group name, no leading/trailing spaces, 1 to 80. */
        name: z.string().trim().min(1).max(80),
        /** Optional detail, up to 1000. */
        description: z.string().trim().max(1000).optional(),
        /** Whole unit or one bed at a time. Defaults to `UNIT`. */
        saleMode: z.enum(UNIT_SALE_MODES).default('UNIT'),
        /** Own bathroom or shared. Defaults to `PRIVATE`. */
        bathroomKind: z.enum(UNIT_BATHROOM_KINDS).default('PRIVATE'),
        /** Price in pesos, above 0, at most 2 decimals. */
        price: unitGroupPriceSchema.optional(),
        /** Currency, defaults to `ARS`. */
        currency: PriceCurrencyEnumSchema.default(PriceCurrencyEnum.ARS),
        /** People per unit, 1 to 100. */
        capacity: z.number().int().min(1).max(100).optional(),
        /** Bedrooms, 0 to 50. */
        bedrooms: z.number().int().min(0).max(50).optional(),
        /** Own bathrooms, 0 to 50. */
        bathrooms: z.number().int().min(0).max(50).optional(),
        /** Beds, defaults to none. */
        beds: z.array(UnitGroupBedSchema).default([]),
        /** Surface in m², above 0, up to `smallint` max. */
        areaM2: z.number().int().positive().max(UNIT_GROUP_MAX_AREA_M2).optional(),
        /** How many units to create with this group, 1 to 50. */
        unitCount: UnitCountSchema
    })
    .strict()
    .superRefine((value, ctx) => {
        if (value.bathroomKind === 'SHARED' && (value.bathrooms ?? 0) !== 0) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['bathrooms'],
                message: 'A shared-bathroom group cannot declare its own bathrooms.'
            });
        }
    })
    .transform(({ price, ...rest }) => ({
        ...rest,
        priceMinor: price === undefined ? undefined : pesosToMinor(price)
    }));

export type UnitGroupInput = z.input<typeof UnitGroupInputSchema>;
export type UnitGroupOutput = z.output<typeof UnitGroupInputSchema>;

// ---------------------------------------------------------------------------
// Group edit input (edición)
// ---------------------------------------------------------------------------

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
export const UnitGroupUpdateSchema = z
    .object({
        name: z.string().trim().min(1).max(80).optional(),
        description: z.string().trim().max(1000).nullish(),
        saleMode: z.enum(UNIT_SALE_MODES).optional(),
        bathroomKind: z.enum(UNIT_BATHROOM_KINDS).optional(),
        price: unitGroupPriceSchema.nullish(),
        currency: PriceCurrencyEnumSchema.optional(),
        capacity: z.number().int().min(1).max(100).nullish(),
        bedrooms: z.number().int().min(0).max(50).nullish(),
        bathrooms: z.number().int().min(0).max(50).nullish(),
        beds: z.array(UnitGroupBedSchema).optional(),
        areaM2: z.number().int().positive().max(UNIT_GROUP_MAX_AREA_M2).nullish(),
        version: z.number().int().positive()
    })
    .strict()
    .superRefine((value: { bathroomKind?: UnitBathroomKind; bathrooms?: number | null }, ctx) => {
        if (
            value.bathroomKind === 'SHARED' &&
            value.bathrooms !== undefined &&
            value.bathrooms !== 0
        ) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['bathrooms'],
                message: 'A shared-bathroom group cannot declare its own bathrooms.'
            });
        }
    })
    .transform(({ price, ...rest }) => ({
        ...rest,
        priceMinor: price === undefined || price === null ? price : pesosToMinor(price)
    }));

export type UnitGroupUpdateInput = z.input<typeof UnitGroupUpdateSchema>;
export type UnitGroupUpdateOutput = z.output<typeof UnitGroupUpdateSchema>;
