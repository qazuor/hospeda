/**
 * Adds identical units to a group, names them and takes them out of service (HOS-55).
 *
 * @module services/accommodation-unit/accommodation-unit.service
 */
import {
    type AccommodationUnitModel,
    accommodationUnitModel,
    accommodationUnits,
    and,
    type DrizzleClient,
    eq,
    isNull,
    type SelectAccommodationUnit
} from '@repo/db';
import {
    PublicationStatusEnum,
    ServiceErrorCode,
    UnitCountSchema,
    type UnitUpdateInput,
    UnitUpdateSchema
} from '@repo/schemas';
import { z } from 'zod';
import { BaseService } from '../../base/base.service';
import type { Actor, ServiceConfig, ServiceOutput } from '../../types';
import { entityNotFoundError } from '../../utils/not-found';
import { extractPostgresErrorCause } from '../../utils/postgres-error-cause';
import { recomputeUnitDerivedFields } from './recompute-unit-derived-fields';
import { resolveNextUnitNames } from './unit-default-names';
import { isOperativeUnit } from './unit-derived-fields';
import {
    assertUnitCount,
    type LockedUnitListing,
    lockUnitGroup,
    lockUnitListing,
    MAX_UNITS_PER_LISTING,
    unitRefusal
} from './unit-listing-lock';
import { runUnitChange, type UnitChange } from './unit-post-commit';

/** The index that keeps two live units of a listing from having the same name. */
const UNIT_NAME_UNIQUE_INDEX = 'accommodationUnit_accommodationId_name_uq';

const ListingSchema = z.object({ accommodationId: z.uuid() });

type ListingInput = { readonly actor: Actor; readonly accommodationId: string };

/** A unit after {@link AccommodationUnitService.patch}. */
export type PatchedUnit = SelectAccommodationUnit & {
    /** Whether this change put it back in service. Internal: no answer of the API shows it. */
    readonly repairEnded: boolean;
};

/** The models of the service; tests replace them. */
export interface AccommodationUnitServiceModels {
    readonly unitModel: AccommodationUnitModel;
}

/** Whether a write failed because another live unit of the listing has the name. */
function isNameTaken(error: unknown): boolean {
    const cause = extractPostgresErrorCause(error);
    return cause?.code === '23505' && cause.constraint === UNIT_NAME_UNIQUE_INDEX;
}

/**
 * The units of a complex or hotel. Same permission rule and same lock order as the groups:
 * listing, group, unit.
 *
 * It NEVER writes `status`: a new unit is born in `DRAFT`, also in a published listing, and only
 * the publication shows it (`scripts/check-unit-status-writers.ts`).
 */
export class AccommodationUnitService extends BaseService {
    private readonly unitModel: AccommodationUnitModel;

    constructor(config: ServiceConfig, models?: Partial<AccommodationUnitServiceModels>) {
        super(config, 'accommodationUnit');
        this.unitModel = models?.unitModel ?? accommodationUnitModel;
    }

    /**
     * Adds units to a group, with the first free names of the listing. They copy nothing: price,
     * photos and amenities are read from the group.
     *
     * @param input.accommodationId - The complex or hotel
     * @param input.groupId - The group
     * @param input.count - How many, from 1 to 50
     * @returns The new units, in `DRAFT` and in order, or the refusal
     */
    addToGroup(
        input: ListingInput & { readonly groupId: string; readonly count: number }
    ): Promise<ServiceOutput<{ readonly units: readonly SelectAccommodationUnit[] }>> {
        return this.runWithLoggingAndValidation({
            methodName: 'addToGroup',
            input,
            schema: ListingSchema.extend({ groupId: z.uuid(), count: UnitCountSchema }),
            execute: ({ accommodationId, groupId, count }, actor) =>
                runUnitChange(async (tx) => {
                    const listing = await lockUnitListing({ accommodationId, actor, tx });
                    await lockUnitGroup({ accommodationId, groupId, tx });
                    const units = await this.unitModel.findByAccommodation({
                        accommodationId,
                        tx
                    });
                    assertUnitCount({ count: units.length + count, max: MAX_UNITS_PER_LISTING });
                    const names = await resolveNextUnitNames({
                        unitNoun: listing.unitNoun,
                        count,
                        takenNames: units.map((unit) => unit.name)
                    });
                    const last = Math.max(
                        -1,
                        ...units
                            .filter((unit) => unit.unitGroupId === groupId)
                            .map((unit) => unit.sortOrder)
                    );
                    const created = await tx
                        .insert(accommodationUnits)
                        .values(
                            names.map((name, index) => ({
                                accommodationId,
                                unitGroupId: groupId,
                                name,
                                sortOrder: last + 1 + index,
                                createdById: actor.id,
                                updatedById: actor.id
                            }))
                        )
                        .returning();
                    await recomputeUnitDerivedFields({ accommodationId, cause: 'COMPOSITION', tx });
                    return {
                        result: { units: created.sort((a, b) => a.sortOrder - b.sortOrder) },
                        edit: { listing, actor, fields: ['units'] }
                    };
                })
        });
    }

    /**
     * Renames a unit or takes it out of service. A unit out of service is not offered, but it keeps
     * its status, its place in the cap, its calendar and its connections.
     *
     * @param input.accommodationId - The complex or hotel
     * @param input.unitId - The unit
     * @param input.data - The changes; what is omitted stays
     * @returns The unit as it was left and whether its repair ended, or the refusal
     */
    patch(
        input: ListingInput & { readonly unitId: string; readonly data: UnitUpdateInput }
    ): Promise<ServiceOutput<PatchedUnit>> {
        return this.runWithLoggingAndValidation({
            methodName: 'patch',
            input,
            schema: ListingSchema.extend({ unitId: z.uuid(), data: UnitUpdateSchema }),
            execute: async ({ accommodationId, unitId, data }, actor) => {
                try {
                    return await runUnitChange((tx) =>
                        this.applyPatch({ accommodationId, unitId, data, actor, tx })
                    );
                } catch (error) {
                    // Mapped out here: the failed write aborted the transaction.
                    if (!isNameTaken(error)) throw error;
                    throw unitRefusal({
                        code: ServiceErrorCode.UNIT_NAME_TAKEN,
                        message: 'Another unit of the listing has that name',
                        details: { name: data.name }
                    });
                }
            }
        });
    }

    private async applyPatch({
        accommodationId,
        unitId,
        data,
        actor,
        tx
    }: ListingInput & {
        readonly unitId: string;
        readonly data: UnitUpdateInput;
        readonly tx: DrizzleClient;
    }): Promise<UnitChange<PatchedUnit>> {
        const listing = await lockUnitListing({ accommodationId, actor, tx });
        const saved = await this.lockUnit({ accommodationId, unitId, tx });
        const name = data.name === saved.name ? undefined : data.name;
        const outOfService =
            data.outOfService === saved.outOfService ? undefined : data.outOfService;
        if (name === undefined && outOfService === undefined)
            return { result: { ...saved, repairEnded: false }, edit: null };
        if (outOfService) await this.assertNotLastOperative({ listing, unit: saved, tx });

        const updated = await this.unitModel.update(
            { id: unitId, accommodationId, deletedAt: null },
            {
                ...(name === undefined ? {} : { name }),
                ...(outOfService === undefined ? {} : { outOfService }),
                updatedAt: new Date(),
                updatedById: actor.id
            },
            tx
        );
        if (!updated) throw entityNotFoundError({ entityName: this.entityName });
        if (outOfService !== undefined) {
            await recomputeUnitDerivedFields({ accommodationId, cause: 'COMPOSITION', tx });
        }
        return {
            result: { ...updated, repairEnded: outOfService === false },
            // The name of a unit is not public: changing only that is not an edit of the listing.
            edit: outOfService === undefined ? null : { listing, actor, fields: ['units'] }
        };
    }

    /** Locks the group of a live unit and then the unit. One of another listing does not exist. */
    private async lockUnit({
        accommodationId,
        unitId,
        tx
    }: {
        readonly accommodationId: string;
        readonly unitId: string;
        readonly tx: DrizzleClient;
    }): Promise<SelectAccommodationUnit> {
        const isTheUnit = and(
            eq(accommodationUnits.id, unitId),
            eq(accommodationUnits.accommodationId, accommodationId),
            isNull(accommodationUnits.deletedAt)
        );
        const [found] = await tx
            .select({ groupId: accommodationUnits.unitGroupId })
            .from(accommodationUnits)
            .where(isTheUnit);
        if (!found) throw entityNotFoundError({ entityName: this.entityName });
        await lockUnitGroup({ accommodationId, groupId: found.groupId, tx });
        const [unit] = await tx.select().from(accommodationUnits).where(isTheUnit).for('update');
        if (!unit) throw entityNotFoundError({ entityName: this.entityName });
        return unit;
    }

    /** Refuses leaving a published listing with nothing to offer. */
    private async assertNotLastOperative({
        listing,
        unit,
        tx
    }: {
        readonly listing: LockedUnitListing;
        readonly unit: SelectAccommodationUnit;
        readonly tx: DrizzleClient;
    }): Promise<void> {
        if (listing.publicationStatus !== PublicationStatusEnum.PUBLISHED) return;
        if (!isOperativeUnit(unit)) return;
        const units = await this.unitModel.findByAccommodation({
            accommodationId: listing.id,
            tx
        });
        if (units.some((other) => other.id !== unit.id && isOperativeUnit(other))) return;
        throw unitRefusal({
            code: ServiceErrorCode.LAST_OPERATIVE_UNIT,
            message: 'A published listing keeps at least one unit in service'
        });
    }
}
