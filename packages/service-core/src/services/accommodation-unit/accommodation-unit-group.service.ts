/**
 * Creates, edits and orders the unit groups of a complex or hotel (HOS-55).
 *
 * @module services/accommodation-unit/accommodation-unit-group.service
 */
import { isDeepStrictEqual } from 'node:util';
import {
    type AccommodationUnitGroupModel,
    type AccommodationUnitModel,
    accommodations,
    accommodationUnitGroupModel,
    accommodationUnitGroups,
    accommodationUnitModel,
    accommodationUnits,
    and,
    type DrizzleClient,
    eq,
    isNull,
    type SelectAccommodationUnit,
    type SelectAccommodationUnitGroup,
    withTransaction
} from '@repo/db';
import {
    ServiceErrorCode,
    UNIT_NOUNS,
    type UnitGroupInput,
    UnitGroupInputSchema,
    type UnitGroupUpdateInput,
    type UnitGroupUpdateOutput,
    UnitGroupUpdateSchema,
    type UnitNoun
} from '@repo/schemas';
import { z } from 'zod';
import { BaseService } from '../../base/base.service';
import { type Actor, type ServiceConfig, ServiceError, type ServiceOutput } from '../../types';
import { entityNotFoundError } from '../../utils/not-found';
import { recomputeUnitDerivedFields } from './recompute-unit-derived-fields';
import { resolveNextUnitNames } from './unit-default-names';
import { readUnitGroupAmenityIds, syncUnitGroupAmenities } from './unit-group-amenities';
import {
    type LockedUnitListing,
    lockUnitListing,
    MAX_UNIT_GROUPS_PER_LISTING,
    MAX_UNITS_PER_LISTING,
    unitRefusal
} from './unit-listing-lock';

const ListingSchema = z.object({ accommodationId: z.uuid() });
const AmenityIdsSchema = z.array(z.uuid());

type ListingInput = { readonly actor: Actor; readonly accommodationId: string };

/** A group with the amenities its units have for themselves. */
export interface UnitGroupWithAmenities {
    readonly group: SelectAccommodationUnitGroup;
    readonly amenityIds: readonly string[];
}

/** What creating a group answers. */
export interface CreatedUnitGroup extends UnitGroupWithAmenities {
    /** Its units, in `DRAFT` and in order. */
    readonly units: readonly SelectAccommodationUnit[];
}

/** The models of the service; tests replace them. */
export interface AccommodationUnitGroupServiceModels {
    readonly groupModel: AccommodationUnitGroupModel;
    readonly unitModel: AccommodationUnitModel;
}

/** The own bathrooms a group is stored with: exactly 0 when the bathroom is shared. */
function resolveBathrooms({
    bathroomKind,
    bathrooms,
    saved
}: {
    readonly bathroomKind: SelectAccommodationUnitGroup['bathroomKind'];
    /** What the request says. `undefined` says nothing. */
    readonly bathrooms?: number | null | undefined;
    readonly saved: number | null;
}): number | null {
    if (bathroomKind !== 'SHARED') return bathrooms === undefined ? saved : bathrooms;
    if (bathrooms !== undefined && bathrooms !== 0) {
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            'bathrooms: a shared-bathroom group cannot declare its own bathrooms'
        );
    }
    return 0;
}

/** Refuses selling by the bed outside a hotel. */
function assertSaleMode({
    family,
    saleMode
}: Pick<LockedUnitListing, 'family'> & Pick<SelectAccommodationUnitGroup, 'saleMode'>): void {
    if (saleMode === 'BED' && family !== 'HOTEL') {
        throw unitRefusal({
            code: ServiceErrorCode.BED_SALE_REQUIRES_HOTEL,
            message: 'Only a hotel sells by the bed'
        });
    }
}

/** Refuses a currency different from the one of the other live groups of the listing. */
function assertCurrency({
    currency,
    others
}: Pick<SelectAccommodationUnitGroup, 'currency'> & {
    readonly others: readonly SelectAccommodationUnitGroup[];
}): void {
    const different = others.find((group) => group.currency !== currency);
    if (different) {
        throw unitRefusal({
            code: ServiceErrorCode.UNIT_CURRENCY_MISMATCH,
            message: 'Every group of a listing uses the same currency',
            details: { currency: different.currency }
        });
    }
}

function assertCount({ count, max }: { readonly count: number; readonly max: number }): void {
    if (count > max) {
        throw unitRefusal({
            code: ServiceErrorCode.UNIT_COUNT_EXCEEDED,
            message: `The listing would go over its maximum of ${max}`,
            details: { max }
        });
    }
}

/**
 * The groups of a complex or hotel. Every operation names its listing and runs in one transaction
 * that locks it first, so the counts, the names and the currency it reads cannot change under it.
 *
 * It extends `BaseService` and not `BaseCrudService`: a group has no generic create, read or delete
 * to offer, and there is nothing to deny when they do not exist.
 */
export class AccommodationUnitGroupService extends BaseService {
    private readonly groupModel: AccommodationUnitGroupModel;
    private readonly unitModel: AccommodationUnitModel;

    constructor(config: ServiceConfig, models?: Partial<AccommodationUnitGroupServiceModels>) {
        super(config, 'accommodationUnitGroup');
        this.groupModel = models?.groupModel ?? accommodationUnitGroupModel;
        this.unitModel = models?.unitModel ?? accommodationUnitModel;
    }

    /**
     * Creates a group with its units, all in `DRAFT`, and its amenities.
     *
     * @param input.accommodationId - The complex or hotel
     * @param input.data - The group, with how many units it has
     * @param input.amenityIds - What each unit has for itself; none when omitted
     * @returns The group, its units and its amenities, or the refusal
     */
    create(
        input: ListingInput & {
            readonly data: UnitGroupInput;
            readonly amenityIds?: readonly string[];
        }
    ): Promise<ServiceOutput<CreatedUnitGroup>> {
        return this.runWithLoggingAndValidation({
            methodName: 'create',
            input,
            schema: ListingSchema.extend({
                data: UnitGroupInputSchema,
                amenityIds: AmenityIdsSchema.default([])
            }),
            execute: ({ accommodationId, data, amenityIds }, actor) =>
                withTransaction(async (tx) => {
                    const listing = await lockUnitListing({ accommodationId, actor, tx });
                    const { unitCount, ...values } = data;
                    assertSaleMode({ family: listing.family, saleMode: values.saleMode });
                    const groups = await this.groupModel.findByAccommodation({
                        accommodationId,
                        tx
                    });
                    assertCurrency({ currency: values.currency, others: groups });
                    const units = await this.unitModel.findByAccommodation({
                        accommodationId,
                        tx
                    });
                    assertCount({ count: groups.length + 1, max: MAX_UNIT_GROUPS_PER_LISTING });
                    assertCount({ count: units.length + unitCount, max: MAX_UNITS_PER_LISTING });

                    const audit = { createdById: actor.id, updatedById: actor.id };
                    const group = await this.groupModel.create(
                        {
                            ...values,
                            ...audit,
                            accommodationId,
                            bathrooms: resolveBathrooms({ ...values, saved: null }),
                            sortOrder: Math.max(-1, ...groups.map((row) => row.sortOrder)) + 1
                        },
                        tx
                    );
                    const names = await resolveNextUnitNames({
                        unitNoun: listing.unitNoun,
                        count: unitCount,
                        takenNames: units.map((unit) => unit.name)
                    });
                    const created = await tx
                        .insert(accommodationUnits)
                        .values(
                            names.map((name, sortOrder) => ({
                                ...audit,
                                accommodationId,
                                unitGroupId: group.id,
                                name,
                                sortOrder
                            }))
                        )
                        .returning();
                    await syncUnitGroupAmenities({
                        accommodationId,
                        unitGroupId: group.id,
                        amenityIds,
                        tx
                    });
                    await recomputeUnitDerivedFields({ accommodationId, cause: 'COMPOSITION', tx });
                    return {
                        group,
                        units: created.sort((a, b) => a.sortOrder - b.sortOrder),
                        amenityIds: await readUnitGroupAmenityIds({ unitGroupId: group.id, tx })
                    };
                })
        });
    }

    /**
     * Edits a group: `null` clears a value and `undefined` leaves it. The version goes up by one
     * when something changes, and a request that changes nothing writes nothing.
     *
     * It does NOT stop a published group from losing a value it needs: AC-4.11 is of U4.5.
     *
     * @param input.accommodationId - The complex or hotel
     * @param input.groupId - The group
     * @param input.data - The changes and the `version` the owner was looking at
     * @param input.amenityIds - The exact amenities it ends with; omitted, they stay
     * @returns The group as it was left, or the refusal
     */
    patch(
        input: ListingInput & {
            readonly groupId: string;
            readonly data: UnitGroupUpdateInput;
            readonly amenityIds?: readonly string[];
        }
    ): Promise<ServiceOutput<UnitGroupWithAmenities>> {
        return this.runWithLoggingAndValidation({
            methodName: 'patch',
            input,
            schema: ListingSchema.extend({
                groupId: z.uuid(),
                data: UnitGroupUpdateSchema,
                amenityIds: AmenityIdsSchema.optional()
            }),
            execute: ({ accommodationId, groupId, data, amenityIds }, actor) =>
                withTransaction(async (tx) => {
                    const listing = await lockUnitListing({ accommodationId, actor, tx });
                    const saved = await this.lockGroup({ accommodationId, groupId, tx });
                    const changes = await this.resolveChanges({ listing, saved, data, tx });
                    const amenitiesChanged =
                        amenityIds !== undefined &&
                        (await syncUnitGroupAmenities({
                            accommodationId,
                            unitGroupId: groupId,
                            amenityIds,
                            tx
                        }));
                    const changedKeys = Object.keys(changes);
                    let group = saved;
                    if (changedKeys.length > 0 || amenitiesChanged) {
                        const updated = await this.groupModel.update(
                            { id: groupId, accommodationId, deletedAt: null },
                            { ...changes, version: saved.version + 1, updatedById: actor.id },
                            tx
                        );
                        if (!updated) throw entityNotFoundError({ entityName: this.entityName });
                        group = updated;
                        const onlyPrice =
                            !amenitiesChanged && changedKeys.every((key) => key === 'priceMinor');
                        await recomputeUnitDerivedFields({
                            accommodationId,
                            cause: onlyPrice ? 'PRICE_EDIT' : 'COMPOSITION',
                            tx
                        });
                    }
                    return {
                        group,
                        amenityIds: await readUnitGroupAmenityIds({ unitGroupId: groupId, tx })
                    };
                })
        });
    }

    /**
     * Orders the groups of a listing. It changes no value the listing derives from them.
     *
     * @param input.accommodationId - The complex or hotel
     * @param input.groupIds - Every live group, once, in the new order
     * @returns The ids in the order they were left, or the refusal
     */
    reorder(
        input: ListingInput & { readonly groupIds: readonly string[] }
    ): Promise<ServiceOutput<{ readonly groupIds: readonly string[] }>> {
        return this.runWithLoggingAndValidation({
            methodName: 'reorder',
            input,
            schema: ListingSchema.extend({ groupIds: z.array(z.uuid()) }),
            execute: ({ accommodationId, groupIds }, actor) =>
                withTransaction(async (tx) => {
                    await lockUnitListing({ accommodationId, actor, tx });
                    const groups = await this.groupModel.findByAccommodation({
                        accommodationId,
                        tx
                    });
                    const asked = new Set(groupIds);
                    if (
                        groupIds.length !== groups.length ||
                        !groups.every(({ id }) => asked.has(id))
                    ) {
                        throw new ServiceError(
                            ServiceErrorCode.VALIDATION_ERROR,
                            'groupIds: must name every live group of the listing exactly once'
                        );
                    }
                    const savedOrder = new Map(groups.map((row) => [row.id, row.sortOrder]));
                    for (const [sortOrder, id] of groupIds.entries()) {
                        if (savedOrder.get(id) === sortOrder) continue;
                        await this.groupModel.update(
                            { id, accommodationId, deletedAt: null },
                            { sortOrder, updatedById: actor.id },
                            tx
                        );
                    }
                    return { groupIds };
                })
        });
    }

    /**
     * Changes the word the owner uses for the units. The units keep their names.
     *
     * @param input.accommodationId - The complex or hotel
     * @param input.unitNoun - The word
     * @returns The word, or the refusal
     */
    setUnitNoun(
        input: ListingInput & { readonly unitNoun: UnitNoun }
    ): Promise<ServiceOutput<{ readonly unitNoun: UnitNoun }>> {
        return this.runWithLoggingAndValidation({
            methodName: 'setUnitNoun',
            input,
            schema: ListingSchema.extend({ unitNoun: z.enum(UNIT_NOUNS) }),
            execute: ({ accommodationId, unitNoun }, actor) =>
                withTransaction(async (tx) => {
                    const listing = await lockUnitListing({ accommodationId, actor, tx });
                    if (listing.unitNoun !== unitNoun) {
                        await tx
                            .update(accommodations)
                            .set({ unitNoun, updatedAt: new Date(), updatedById: actor.id })
                            .where(eq(accommodations.id, accommodationId));
                    }
                    return { unitNoun };
                })
        });
    }

    /** Locks a live group of the listing. One of another listing does not exist. */
    private async lockGroup({
        accommodationId,
        groupId,
        tx
    }: {
        readonly accommodationId: string;
        readonly groupId: string;
        readonly tx: DrizzleClient;
    }): Promise<SelectAccommodationUnitGroup> {
        const [group] = await tx
            .select()
            .from(accommodationUnitGroups)
            .where(
                and(
                    eq(accommodationUnitGroups.id, groupId),
                    eq(accommodationUnitGroups.accommodationId, accommodationId),
                    isNull(accommodationUnitGroups.deletedAt)
                )
            )
            .for('update');
        if (!group) throw entityNotFoundError({ entityName: this.entityName });
        return group;
    }

    /** Checks an edit against the group as it would be left, and keeps only what changes. */
    private async resolveChanges({
        listing,
        saved,
        data,
        tx
    }: {
        readonly listing: LockedUnitListing;
        readonly saved: SelectAccommodationUnitGroup;
        readonly data: UnitGroupUpdateOutput;
        readonly tx: DrizzleClient;
    }): Promise<Partial<SelectAccommodationUnitGroup>> {
        const { version, ...values } = data;
        if (version !== saved.version) {
            throw unitRefusal({
                code: ServiceErrorCode.STALE_VERSION,
                message: 'The group changed since it was read',
                details: { currentVersion: saved.version }
            });
        }
        const next = {
            ...values,
            bathrooms: resolveBathrooms({
                bathroomKind: values.bathroomKind ?? saved.bathroomKind,
                bathrooms: values.bathrooms,
                saved: saved.bathrooms
            })
        };
        if (next.saleMode) assertSaleMode({ family: listing.family, saleMode: next.saleMode });
        if (next.currency && next.currency !== saved.currency) {
            const groups = await this.groupModel.findByAccommodation({
                accommodationId: listing.id,
                tx
            });
            assertCurrency({
                currency: next.currency,
                others: groups.filter(({ id }) => id !== saved.id)
            });
        }
        return Object.fromEntries(
            Object.entries(next).filter(
                ([key, value]) =>
                    value !== undefined &&
                    !isDeepStrictEqual(value, saved[key as keyof SelectAccommodationUnitGroup])
            )
        );
    }
}
