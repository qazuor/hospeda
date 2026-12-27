/**
 * The amenities each unit of a group has for itself (HOS-55). The ones of the whole establishment
 * stay in `r_accommodation_amenity`, and an amenity is never in both places.
 *
 * @module services/accommodation-unit/unit-group-amenities
 */
import {
    amenities,
    amenityModel,
    and,
    type DrizzleClient,
    eq,
    inArray,
    rAccommodationAmenity,
    rAccommodationUnitGroupAmenity
} from '@repo/db';
import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../types';
import { validateCatalogIds } from '../../utils/junction-sync';

/** Input of {@link syncUnitGroupAmenities}. */
export interface SyncUnitGroupAmenitiesInput {
    readonly accommodationId: string;
    readonly unitGroupId: string;
    /** The exact set the group ends with. Repeated ids count once. */
    readonly amenityIds: readonly string[];
    readonly tx: DrizzleClient;
}

/**
 * Reads the amenities of a group.
 *
 * @param input.unitGroupId - The group
 * @param input.tx - The transaction
 * @returns Their ids, in a stable order
 */
export async function readUnitGroupAmenityIds({
    unitGroupId,
    tx
}: Pick<SyncUnitGroupAmenitiesInput, 'unitGroupId' | 'tx'>): Promise<readonly string[]> {
    const rows = await tx
        .select({ amenityId: rAccommodationUnitGroupAmenity.amenityId })
        .from(rAccommodationUnitGroupAmenity)
        .where(eq(rAccommodationUnitGroupAmenity.unitGroupId, unitGroupId))
        .orderBy(rAccommodationUnitGroupAmenity.amenityId);
    return rows.map(({ amenityId }) => amenityId);
}

/**
 * Reads the amenities of many groups in one query.
 *
 * @param input.unitGroupIds - The groups. None answers an empty map without a query
 * @param input.tx - The transaction
 * @returns The amenity ids by group, in a stable order. A group without any is not a key
 */
export async function readAmenityIdsByUnitGroup({
    unitGroupIds,
    tx
}: {
    readonly unitGroupIds: readonly string[];
    readonly tx: DrizzleClient;
}): Promise<ReadonlyMap<string, readonly string[]>> {
    const byGroup = new Map<string, string[]>();
    if (unitGroupIds.length === 0) return byGroup;
    const rows = await tx
        .select()
        .from(rAccommodationUnitGroupAmenity)
        .where(inArray(rAccommodationUnitGroupAmenity.unitGroupId, [...unitGroupIds]))
        .orderBy(rAccommodationUnitGroupAmenity.amenityId);
    for (const { unitGroupId, amenityId } of rows) {
        byGroup.set(unitGroupId, [...(byGroup.get(unitGroupId) ?? []), amenityId]);
    }
    return byGroup;
}

/** Refuses the amenities the whole establishment already has, and names them. */
async function assertNotOfTheWholeListing({
    accommodationId,
    amenityIds,
    tx
}: Omit<SyncUnitGroupAmenitiesInput, 'unitGroupId'>): Promise<void> {
    const shared = await tx
        .select({ slug: amenities.slug })
        .from(rAccommodationAmenity)
        .innerJoin(amenities, eq(amenities.id, rAccommodationAmenity.amenityId))
        .where(
            and(
                eq(rAccommodationAmenity.accommodationId, accommodationId),
                inArray(rAccommodationAmenity.amenityId, [...amenityIds])
            )
        )
        .orderBy(amenities.slug);
    if (shared.length === 0) return;
    const slugs = shared.map(({ slug }) => slug);
    throw new ServiceError(
        ServiceErrorCode.VALIDATION_ERROR,
        `amenity already on the whole listing: ${slugs.join(', ')}`,
        { amenitySlugs: slugs }
    );
}

/**
 * Leaves a group with exactly the given amenities. Same rules as `syncAmenityJunction`: an unknown
 * id is refused, and so is a retired one, unless the group already has it.
 *
 * @param input - {@link SyncUnitGroupAmenitiesInput}
 * @returns Whether anything changed
 * @throws {ServiceError} `VALIDATION_ERROR` when an id is unknown, retired, or already on the whole
 *   listing. The message names it.
 */
export async function syncUnitGroupAmenities({
    accommodationId,
    unitGroupId,
    amenityIds,
    tx
}: SyncUnitGroupAmenitiesInput): Promise<boolean> {
    const current = new Set(await readUnitGroupAmenityIds({ unitGroupId, tx }));
    const target = new Set(amenityIds);
    if (target.size > 0) {
        await validateCatalogIds({
            ids: [...target],
            findByIds: (ids, txClient) => amenityModel.findByIds(ids, txClient),
            entityLabel: 'amenity',
            alreadyLinkedIds: current,
            tx
        });
        await assertNotOfTheWholeListing({ accommodationId, amenityIds: [...target], tx });
    }

    const removed = [...current].filter((id) => !target.has(id));
    const added = [...target].filter((id) => !current.has(id));
    if (removed.length > 0) {
        await tx
            .delete(rAccommodationUnitGroupAmenity)
            .where(
                and(
                    eq(rAccommodationUnitGroupAmenity.unitGroupId, unitGroupId),
                    inArray(rAccommodationUnitGroupAmenity.amenityId, removed)
                )
            );
    }
    if (added.length > 0) {
        await tx
            .insert(rAccommodationUnitGroupAmenity)
            .values(added.map((amenityId) => ({ unitGroupId, amenityId })));
    }
    return removed.length > 0 || added.length > 0;
}
