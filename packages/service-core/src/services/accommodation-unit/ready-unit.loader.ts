/**
 * Reads which complexes and hotels have a unit that could be published (HOS-55).
 *
 * @module services/accommodation-unit/ready-unit.loader
 */
import {
    accommodationMediaModel,
    accommodationUnitGroupModel,
    accommodationUnitModel,
    type DrizzleClient,
    type SelectAccommodationMedia
} from '@repo/db';
import type { Accommodation } from '@repo/schemas';
import { readAccommodationFamily } from './accommodation-family';
import { hasReadyUnit } from './unit-readiness';

/**
 * Finds, among many listings, the complexes and hotels with a ready unit. It costs three queries
 * however many there are, and none when every listing is a common one.
 *
 * @param input.accommodations - The stored listings, of any family
 * @param input.tx - Optional transaction client
 * @returns The ids of the complexes and hotels with a ready unit
 */
export async function findAccommodationsWithReadyUnit({
    accommodations,
    tx
}: {
    readonly accommodations: readonly Accommodation[];
    readonly tx?: DrizzleClient;
}): Promise<ReadonlySet<string>> {
    const accommodationIds = accommodations
        .filter((accommodation) => readAccommodationFamily(accommodation) !== 'SINGLE')
        .map(({ id }) => id);
    if (accommodationIds.length === 0) return new Set();

    const units = await accommodationUnitModel.findByAccommodationIds({ accommodationIds, tx });
    const groups = await accommodationUnitGroupModel.findByAccommodationIds({
        accommodationIds,
        tx
    });
    const photos = await accommodationMediaModel.findByAccommodations({
        accommodationIds,
        owner: 'all',
        state: 'visible',
        ...(tx === undefined ? {} : { tx })
    });

    return new Set(
        accommodationIds.filter((accommodationId) => {
            // TYPE-WORKAROUND: the row carries `unitGroupId`, which the entity schema does not declare.
            const rows = (photos.get(accommodationId) ?? []) as unknown as readonly Pick<
                SelectAccommodationMedia,
                'unitGroupId'
            >[];
            const groupsWithPhoto = new Set(rows.map(({ unitGroupId }) => unitGroupId));
            return hasReadyUnit({
                units: units.filter((unit) => unit.accommodationId === accommodationId),
                groups: groups
                    .filter((group) => group.accommodationId === accommodationId)
                    .map((group) => ({ ...group, hasVisiblePhoto: groupsWithPhoto.has(group.id) }))
            });
        })
    );
}
