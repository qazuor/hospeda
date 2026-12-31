import type { PlanChangeUnitChoice, UnitNoun } from '@repo/schemas';

/** A stable id per limit and position. */
const unitId = (limitKey: string, index: number) =>
    `123e4567-e89b-42d3-a456-42661417${limitKey === 'max_hotel_rooms' ? '2' : '1'}${String(index).padStart(3, '0')}`;

const NAMES: Partial<Record<UnitNoun, string>> = {
    CABIN: 'Cabaña',
    APARTMENT: 'Departamento'
};

/** A list of units to choose between, as the preview answers it. */
export function unitChoice({
    limitKey = 'max_complex_units',
    unitNoun = 'CABIN',
    count,
    targetLimit,
    selected = [],
    listings = ['Cabañas del Río']
}: {
    readonly limitKey?: PlanChangeUnitChoice['limitKey'];
    readonly unitNoun?: UnitNoun;
    readonly count: number;
    readonly targetLimit: number;
    /** Positions already chosen, from 0. */
    readonly selected?: readonly number[];
    readonly listings?: readonly string[];
}): PlanChangeUnitChoice {
    return {
        limitKey,
        targetLimit,
        units: Array.from({ length: count }, (_, index) => ({
            id: unitId(limitKey, index),
            name: `${NAMES[unitNoun]} ${index + 1}`,
            listingName: listings[index % listings.length] as string,
            unitNoun
        })),
        selected: selected.map((index) => unitId(limitKey, index))
    };
}
