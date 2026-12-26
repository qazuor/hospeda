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
    UNIT_SALE_MODES
} from '../../enums/index.js';

// ---------------------------------------------------------------------------
// Price: pesos in, integer centavos out
// ---------------------------------------------------------------------------

/**
 * The largest amount of centavos a group may hold: the exact maximum of a
 * PostgreSQL `integer`. A group price above this cannot be stored.
 */
export const UNIT_GROUP_MAX_PRICE_MINOR = 2_147_483_647;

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
        price: z
            .number()
            .positive()
            .refine(hasAtMostTwoDecimals)
            .refine((value) => pesosToMinor(value) <= UNIT_GROUP_MAX_PRICE_MINOR)
            .optional(),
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
        /** Surface in m², above 0. */
        areaM2: z.number().int().positive().optional(),
        /** How many units to create with this group, 1 to 50. */
        unitCount: z.number().int().min(1).max(50)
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
