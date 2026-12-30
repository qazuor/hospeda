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
    accommodationUnitModel,
    type DrizzleClient,
    eq,
    type SelectAccommodationUnit,
    type SelectAccommodationUnitGroup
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
import { insertUnitGroup } from './insert-unit-group';
import { assertPublishedGroupKeeps } from './published-unit-requirement';
import { recomputeUnitDerivedFields } from './recompute-unit-derived-fields';
import { readUnitGroupAmenityIds, syncUnitGroupAmenities } from './unit-group-amenities';
import {
    assertUnitCount,
    type LockedUnitListing,
    lockUnitGroup,
    lockUnitListing,
    MAX_UNIT_GROUPS_PER_LISTING,
    MAX_UNITS_PER_LISTING,
    UNIT_GROUP_ENTITY_NAME,
    unitRefusal
} from './unit-listing-lock';
import { runUnitChange } from './unit-post-commit';
import { resolveUnitGroupMissing } from './unit-readiness';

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
        super(config, UNIT_GROUP_ENTITY_NAME);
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
                runUnitChange(async (tx) => {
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
                    assertUnitCount({ count: groups.length + 1, max: MAX_UNIT_GROUPS_PER_LISTING });
                    assertUnitCount({
                        count: units.length + unitCount,
                        max: MAX_UNITS_PER_LISTING
                    });

                    const { group, units: created } = await insertUnitGroup({
                        listing,
                        values: {
                            ...values,
                            bathrooms: resolveBathrooms({ ...values, saved: null }),
                            sortOrder: Math.max(-1, ...groups.map((row) => row.sortOrder)) + 1
                        },
                        unitCount,
                        takenNames: units.map((unit) => unit.name),
                        actorId: actor.id,
                        groupModel: this.groupModel,
                        tx
                    });
                    await syncUnitGroupAmenities({
                        accommodationId,
                        unitGroupId: group.id,
                        amenityIds,
                        tx
                    });
                    await recomputeUnitDerivedFields({ accommodationId, cause: 'COMPOSITION', tx });
                    return {
                        result: {
                            group,
                            units: created,
                            amenityIds: await readUnitGroupAmenityIds({
                                unitGroupId: group.id,
                                tx
                            })
                        },
                        edit: { listing, actor, fields: ['unitGroups'] }
                    };
                })
        });
    }

    /**
     * Edits a group: `null` clears a value and `undefined` leaves it. The version goes up by one
     * when something changes, and a request that changes nothing writes nothing.
     *
     * A group with a published unit cannot lose a value its units need (AC-4.11). One that was
     * already missing it can still be edited.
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
                runUnitChange(async (tx) => {
                    const listing = await lockUnitListing({ accommodationId, actor, tx });
                    const saved = await lockUnitGroup({ accommodationId, groupId, tx });
                    const changes = await this.resolveChanges({ listing, saved, data, tx });
                    // The photo is not edited here: its removal has its own check.
                    const missing = (group: SelectAccommodationUnitGroup) =>
                        resolveUnitGroupMissing({ group, hasVisiblePhoto: true });
                    await assertPublishedGroupKeeps({
                        unitGroupId: groupId,
                        before: missing(saved),
                        after: missing({ ...saved, ...changes }),
                        tx
                    });
                    const amenitiesChanged =
                        amenityIds !== undefined &&
                        (await syncUnitGroupAmenities({
                            accommodationId,
                            unitGroupId: groupId,
                            amenityIds,
                            tx
                        }));
                    const changedKeys = Object.keys(changes);
                    const changed = changedKeys.length > 0 || amenitiesChanged;
                    let group = saved;
                    if (changed) {
                        const updated = await this.groupModel.update(
                            { id: groupId, accommodationId, deletedAt: null },
                            {
                                ...changes,
                                version: saved.version + 1,
                                updatedAt: new Date(),
                                updatedById: actor.id
                            },
                            tx
                        );
                        if (!updated) throw entityNotFoundError({ entityName: this.entityName });
                        group = updated;
                        // A first price, or removing it, changes which groups count: that is not
                        // the owner lowering or raising a price. What else was saved with a new
                        // price (a name, the capacity) does not move the "From" price, except what
                        // makes the two amounts not comparable.
                        const isPriceEdit =
                            changedKeys.includes('priceMinor') &&
                            !changedKeys.includes('currency') &&
                            !changedKeys.includes('saleMode') &&
                            saved.priceMinor !== null &&
                            group.priceMinor !== null;
                        await recomputeUnitDerivedFields({
                            accommodationId,
                            cause: isPriceEdit ? 'PRICE_EDIT' : 'COMPOSITION',
                            tx
                        });
                    }
                    return {
                        result: {
                            group,
                            amenityIds: await readUnitGroupAmenityIds({ unitGroupId: groupId, tx })
                        },
                        edit: changed ? { listing, actor, fields: ['unitGroups'] } : null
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
                runUnitChange(async (tx) => {
                    const listing = await lockUnitListing({ accommodationId, actor, tx });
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
                    const moved = [...groupIds.entries()].filter(
                        ([sortOrder, id]) => savedOrder.get(id) !== sortOrder
                    );
                    for (const [sortOrder, id] of moved) {
                        await this.groupModel.update(
                            { id, accommodationId, deletedAt: null },
                            { sortOrder, updatedById: actor.id },
                            tx
                        );
                    }
                    return {
                        result: { groupIds },
                        edit: moved.length > 0 ? { listing, actor, fields: ['unitGroups'] } : null
                    };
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
                runUnitChange(async (tx) => {
                    const listing = await lockUnitListing({ accommodationId, actor, tx });
                    const changed = listing.unitNoun !== unitNoun;
                    if (changed) {
                        await tx
                            .update(accommodations)
                            .set({ unitNoun, updatedAt: new Date(), updatedById: actor.id })
                            .where(eq(accommodations.id, accommodationId));
                    }
                    return {
                        result: { unitNoun },
                        edit: changed ? { listing, actor, fields: ['units'] } : null
                    };
                })
        });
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
