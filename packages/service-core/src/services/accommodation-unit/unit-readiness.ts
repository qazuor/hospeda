/**
 * What a unit of a complex or hotel needs before it can be published (HOS-55). Pure: the rows come
 * from `ready-unit.loader.ts`. Its data and photos are the ones of its group.
 *
 * @module services/accommodation-unit/unit-readiness
 */
import type { SelectAccommodationUnit, SelectAccommodationUnitGroup } from '@repo/db';

/** The values of a group every unit needs answered. `0` is an answer: a studio has no bedrooms. */
const REQUIRED_VALUES = ['priceMinor', 'capacity', 'bedrooms', 'bathrooms'] as const;

const MISSING_NAME = {
    priceMinor: 'price',
    capacity: 'capacity',
    bedrooms: 'bedrooms',
    bathrooms: 'bathrooms'
} as const;

/** One thing a group still needs. */
export type UnitGroupMissing = 'name' | (typeof MISSING_NAME)[keyof typeof MISSING_NAME] | 'photo';

/** The facts of a group the check reads. */
export type ReadinessGroup = Pick<
    SelectAccommodationUnitGroup,
    'name' | (typeof REQUIRED_VALUES)[number]
>;

/**
 * Lists everything a group still needs for its units to be published.
 *
 * @param input.group - The group
 * @param input.hasVisiblePhoto - Whether it has a photo of its own that can be shown: in state
 *   `visible`, not deleted and not waiting for its remote deletion
 * @returns What is missing, in the order the owner meets it. Empty when it is complete
 */
export function resolveUnitGroupMissing({
    group,
    hasVisiblePhoto
}: {
    readonly group: ReadinessGroup;
    readonly hasVisiblePhoto: boolean;
}): readonly UnitGroupMissing[] {
    return [
        ...(group.name.trim().length === 0 ? (['name'] as const) : []),
        ...REQUIRED_VALUES.filter((key) => group[key] === null).map((key) => MISSING_NAME[key]),
        ...(hasVisiblePhoto ? [] : (['photo'] as const))
    ];
}

/**
 * Whether some unit could be published now: one in service whose group is complete. Its status does
 * not matter, because publishing the listing is what publishes the units.
 *
 * @param input.units - The live units of the listing
 * @param input.groups - Its live groups, each with whether it has a photo that can be shown
 */
export function hasReadyUnit({
    units,
    groups
}: {
    readonly units: readonly Pick<SelectAccommodationUnit, 'unitGroupId' | 'outOfService'>[];
    readonly groups: readonly (ReadinessGroup & {
        readonly id: string;
        readonly hasVisiblePhoto: boolean;
    })[];
}): boolean {
    const complete = new Set(
        groups
            .filter(
                (group) =>
                    resolveUnitGroupMissing({ group, hasVisiblePhoto: group.hasVisiblePhoto })
                        .length === 0
            )
            .map(({ id }) => id)
    );
    return units.some((unit) => !unit.outOfService && complete.has(unit.unitGroupId));
}
