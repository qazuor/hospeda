/**
 * What a complex or hotel shows as its own price, capacity and rooms, worked out from its units
 * (HOS-55). Pure: `recompute-unit-derived-fields.ts` reads the rows and stores the result.
 *
 * @module services/accommodation-unit/unit-derived-fields
 */
import type { SelectAccommodationUnit, SelectAccommodationUnitGroup } from '@repo/db';

/** The facts of a unit the calculation needs. */
export type DerivedFieldsUnit = Pick<
    SelectAccommodationUnit,
    'status' | 'outOfService' | 'deletedAt'
>;

/** The facts of a group the calculation needs, with its units. */
export type DerivedFieldsGroup = Pick<
    SelectAccommodationUnitGroup,
    | 'name'
    | 'priceMinor'
    | 'currency'
    | 'capacity'
    | 'bedrooms'
    | 'bathrooms'
    | 'beds'
    | 'deletedAt'
> & { readonly units: readonly DerivedFieldsUnit[] };

/** The keys of `accommodations.extra_info` that belong to the units of a complex or hotel. */
export const UNIT_DERIVED_EXTRA_INFO_KEYS = ['capacity', 'bedrooms', 'bathrooms', 'beds'] as const;

/** Input of {@link computeUnitDerivedFields}. */
export interface ComputeUnitDerivedFieldsInput {
    readonly groups: readonly DerivedFieldsGroup[];
    /** Whether the listing is `PUBLISHED`. */
    readonly isPublished: boolean;
}

/** What {@link computeUnitDerivedFields} answers. */
export interface UnitDerivedFields {
    /** In pesos, like the column of the listing. `null` when no group counts. */
    readonly price: {
        readonly price: number;
        readonly currency: DerivedFieldsGroup['currency'];
    } | null;
    /** Only the keys with a value: a missing one must be removed from the listing. */
    readonly extraInfo: Readonly<
        Partial<Record<(typeof UNIT_DERIVED_EXTRA_INFO_KEYS)[number], number>>
    >;
}

/**
 * Whether a unit can receive guests now: live, published and in service.
 *
 * @param unit - The unit
 */
export function isOperativeUnit(unit: DerivedFieldsUnit): boolean {
    return unit.deletedAt === null && unit.status === 'PUBLISHED' && !unit.outOfService;
}

/** Whether the group has every value the calculation reads. Its photo does not matter here. */
function hasAllValues(group: DerivedFieldsGroup): boolean {
    return (
        group.name.trim().length > 0 &&
        group.priceMinor !== null &&
        group.capacity !== null &&
        group.bedrooms !== null &&
        group.bathrooms !== null
    );
}

/** The largest answered value, or `undefined` when none is. */
function largest(values: readonly (number | null)[]): number | undefined {
    const answered = values.filter((value) => value !== null);
    return answered.length === 0 ? undefined : Math.max(...answered);
}

/**
 * Works out the "Desde" price, capacity, bedrooms, bathrooms and beds of a complex or hotel.
 *
 * A published listing counts the groups with an operative unit. One that is not published counts
 * the groups with every value and some unit, so the owner's preview shows something. Capacity and
 * rooms are those of the largest group and NEVER a sum: no guest can book the sum as one place.
 *
 * `beds` is left out when no group lists its beds: a stored `0` would be shown as "0 camas".
 *
 * @param input - {@link ComputeUnitDerivedFieldsInput}
 * @returns The values to store
 */
export function computeUnitDerivedFields({
    groups,
    isPublished
}: ComputeUnitDerivedFieldsInput): UnitDerivedFields {
    const counted = groups.filter(
        (group) =>
            group.deletedAt === null &&
            (isPublished
                ? group.units.some(isOperativeUnit)
                : hasAllValues(group) && group.units.some((unit) => unit.deletedAt === null))
    );

    let price: UnitDerivedFields['price'] = null;
    for (const { priceMinor, currency } of counted) {
        if (priceMinor === null) continue;
        const pesos = priceMinor / 100;
        if (price === null || pesos < price.price) price = { price: pesos, currency };
    }

    const capacity = largest(counted.map((group) => group.capacity));
    const bedrooms = largest(counted.map((group) => group.bedrooms));
    const bathrooms = largest(counted.map((group) => group.bathrooms));
    const beds = largest(
        counted.map((group) => group.beds.reduce((total, bed) => total + bed.count, 0))
    );

    return {
        price,
        extraInfo: {
            ...(capacity === undefined ? {} : { capacity }),
            ...(bedrooms === undefined ? {} : { bedrooms }),
            ...(bathrooms === undefined ? {} : { bathrooms }),
            ...(beds ? { beds } : {})
        }
    };
}
