/**
 * What the unit routes of the owner share (HOS-55): the services, the error helper and how a row
 * is answered.
 *
 * @module routes/accommodation/protected/units/unit-routes.shared
 */
import type {
    SelectAccommodationCommonArea,
    SelectAccommodationUnit,
    SelectAccommodationUnitGroup
} from '@repo/db';
import {
    type OwnerCommonArea,
    type OwnerListedUnitGroup,
    type OwnerUnit,
    type OwnerUnitGroup,
    type OwnerUnitGroupWithUnits,
    PriceCurrencyEnum
} from '@repo/schemas';
import {
    AccommodationCommonAreaService,
    AccommodationFamilyService,
    AccommodationUnitGroupMediaService,
    AccommodationUnitGroupService,
    AccommodationUnitReadService,
    AccommodationUnitService,
    type OwnedUnitGroup,
    type ServiceOutput,
    UnitDeletionService,
    UnitOccupancyService,
    UnitStatsService
} from '@repo/service-core';
// Same module instance `utils/response-helpers` compares against (see sectionStates.ts).
import { ServiceError } from '@repo/service-core/types';
import { apiLogger } from '../../../../utils/logger';

/** Changes what a listing is while it was never published. */
export const familyService = new AccommodationFamilyService({ logger: apiLogger });

/** Creates, edits and orders the groups. */
export const unitGroupService = new AccommodationUnitGroupService({ logger: apiLogger });

/** Adds and orders the photos of the groups. */
export const unitGroupMediaService = new AccommodationUnitGroupMediaService({ logger: apiLogger });

/** Adds, names and takes units out of service. */
export const unitService = new AccommodationUnitService({ logger: apiLogger });

/** Deletes units and groups. */
export const unitDeletionService = new UnitDeletionService({ logger: apiLogger });

/** Reads and changes the common areas of a listing. */
export const commonAreaService = new AccommodationCommonAreaService({ logger: apiLogger });

/** Blocks and frees nights of several units by hand. */
export const unitOccupancyService = new UnitOccupancyService({ logger: apiLogger });

/** Counts what happened with each group. */
export const unitStatsService = new UnitStatsService({ logger: apiLogger });

/** Reads the units of a listing. */
export const unitReadService = new AccommodationUnitReadService({ logger: apiLogger });

/**
 * Unwraps a service result. It rethrows the error with its four parts: the client needs the
 * `details` and the `reason` of the unit codes.
 *
 * @param result - What the service answered
 * @returns Its data
 * @throws {ServiceError} The refusal, complete
 */
export function unitResult<T>(result: ServiceOutput<T>): T {
    const { error } = result;
    if (error) throw new ServiceError(error.code, error.message, error.details, error.reason);
    return result.data;
}

/**
 * How an operation runs its service call. The admin routes pass the one that opens the support
 * authorization, around the write alone; the owner's routes pass none.
 */
export type RunContentCall = <T>(run: () => Promise<T>) => Promise<T>;

/** Runs the call as is: what the routes of the owner do. */
export const runDirectly: RunContentCall = (run) => run();

/** Answers a unit: only what its owner uses. */
export function toOwnerUnit({
    id,
    unitGroupId,
    name,
    status,
    outOfService,
    sortOrder
}: SelectAccommodationUnit): OwnerUnit {
    return { id, unitGroupId, name, status, outOfService, sortOrder };
}

/** Answers a group, with its price in pesos. */
export function toOwnerUnitGroup({
    group,
    amenityIds
}: {
    readonly group: SelectAccommodationUnitGroup;
    readonly amenityIds: readonly string[];
}): OwnerUnitGroup {
    return {
        id: group.id,
        name: group.name,
        description: group.description,
        saleMode: group.saleMode,
        bathroomKind: group.bathroomKind,
        price: group.priceMinor === null ? null : group.priceMinor / 100,
        currency: PriceCurrencyEnum[group.currency],
        capacity: group.capacity,
        bedrooms: group.bedrooms,
        bathrooms: group.bathrooms,
        beds: [...group.beds],
        areaM2: group.areaM2,
        sortOrder: group.sortOrder,
        version: group.version,
        amenityIds: [...amenityIds]
    };
}

/** Answers a group with its units. */
export function toOwnerUnitGroupWithUnits({
    units,
    ...group
}: {
    readonly group: SelectAccommodationUnitGroup;
    readonly amenityIds: readonly string[];
    readonly units: readonly SelectAccommodationUnit[];
}): OwnerUnitGroupWithUnits {
    return { ...toOwnerUnitGroup(group), units: units.map(toOwnerUnit) };
}

/** Answers a group as the list tells it: with its units, its cover and what it still needs. */
export function toOwnerListedUnitGroup({
    coverUrl,
    missing,
    ...group
}: OwnedUnitGroup): OwnerListedUnitGroup {
    return { ...toOwnerUnitGroupWithUnits(group), coverUrl, missing: [...missing] };
}

/** Answers a common area: only what its owner uses. */
export function toOwnerCommonArea({
    id,
    kind,
    name,
    description,
    schedule,
    isPaidExtra,
    sortOrder
}: SelectAccommodationCommonArea): OwnerCommonArea {
    return { id, kind, name, description, schedule, isPaidExtra, sortOrder };
}
