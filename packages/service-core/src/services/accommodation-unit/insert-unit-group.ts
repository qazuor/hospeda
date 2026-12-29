/**
 * Writes a unit group with its units (HOS-55). The caller holds the listing, checked the values and
 * recomputes what the listing derives from its units.
 *
 * @module services/accommodation-unit/insert-unit-group
 */
import {
    type AccommodationUnitGroupModel,
    accommodationUnitGroupModel,
    accommodationUnits,
    type DrizzleClient,
    type InsertAccommodationUnitGroup,
    type SelectAccommodationUnit,
    type SelectAccommodationUnitGroup
} from '@repo/db';
import type { UnitNoun } from '@repo/schemas';
import { resolveNextUnitNames } from './unit-default-names';

/** Input of {@link insertUnitGroup}. */
export interface InsertUnitGroupInput {
    /** The listing the transaction holds, already a complex or hotel. */
    readonly listing: { readonly id: string; readonly unitNoun: UnitNoun };
    /** The group, with its price in centavos. */
    readonly values: Omit<
        InsertAccommodationUnitGroup,
        'accommodationId' | 'createdById' | 'updatedById'
    >;
    readonly unitCount: number;
    /** The names of every live unit of the listing. */
    readonly takenNames: readonly string[];
    readonly actorId: string;
    readonly groupModel?: AccommodationUnitGroupModel;
    readonly tx: DrizzleClient;
}

/**
 * Inserts the group and its units, all in `DRAFT` and with the first free names.
 *
 * @param input - {@link InsertUnitGroupInput}
 * @returns The group, and its units in order
 */
export async function insertUnitGroup({
    listing,
    values,
    unitCount,
    takenNames,
    actorId,
    groupModel = accommodationUnitGroupModel,
    tx
}: InsertUnitGroupInput): Promise<{
    readonly group: SelectAccommodationUnitGroup;
    readonly units: readonly SelectAccommodationUnit[];
}> {
    const row = { accommodationId: listing.id, createdById: actorId, updatedById: actorId };
    const group = await groupModel.create({ ...values, ...row }, tx);
    const names = await resolveNextUnitNames({
        unitNoun: listing.unitNoun,
        count: unitCount,
        takenNames
    });
    const units = await tx
        .insert(accommodationUnits)
        .values(
            names.map((name, sortOrder) => ({ ...row, unitGroupId: group.id, name, sortOrder }))
        )
        .returning();
    return { group, units: units.sort((a, b) => a.sortOrder - b.sortOrder) };
}
