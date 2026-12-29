/**
 * What the own detail of an accommodation says about its units (HOS-55).
 *
 * @module routes/accommodation/protected/units/own-detail-units
 */
import type { Accommodation, AccommodationProtected } from '@repo/schemas';
import { type Actor, readAccommodationFamily } from '@repo/service-core';
import {
    commonAreaService,
    toOwnerCommonArea,
    toOwnerUnitGroupWithUnits,
    unitReadService,
    unitResult
} from './unit-routes.shared';

/** The fields of the own detail that only a complex or hotel fills. */
export type OwnDetailUnits = Pick<
    AccommodationProtected,
    'family' | 'unitNoun' | 'unitGroups' | 'commonAreas'
>;

/**
 * Reads the groups, units and common areas of an accommodation, drafts and stored ones included. A
 * common listing has none and is answered without a query.
 *
 * Call it only after checking who may read the listing.
 *
 * @param input.actor - Who asks
 * @param input.accommodation - The listing, already read
 */
export async function readOwnDetailUnits({
    actor,
    accommodation
}: {
    readonly actor: Actor;
    readonly accommodation: Accommodation;
}): Promise<OwnDetailUnits> {
    const family = readAccommodationFamily(accommodation);
    if (family === 'SINGLE') return { family, unitNoun: null, unitGroups: [], commonAreas: [] };

    const input = { actor, accommodationId: accommodation.id };
    const [units, areas] = await Promise.all([
        unitReadService.list(input),
        commonAreaService.list(input)
    ]);
    const { unitNoun, groups } = unitResult(units);
    return {
        family,
        unitNoun,
        unitGroups: groups.map(toOwnerUnitGroupWithUnits),
        commonAreas: unitResult(areas).commonAreas.map(({ area, mediaIds }) => ({
            ...toOwnerCommonArea(area),
            mediaIds: [...mediaIds]
        }))
    };
}
