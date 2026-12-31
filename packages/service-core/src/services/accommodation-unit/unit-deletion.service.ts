/**
 * Deletes a unit or a whole group of a complex or hotel, never with a future booking the owner did
 * not see (HOS-4475).
 *
 * Lock order: listing, group, units by `id`. A calendar sync, a calendar connection and a block by
 * hand take the same listing and unit rows, so the bookings read here are the ones deleted here.
 * Nothing remote is called: the calendars and the photos are marked, and the daily retry
 * (`listing-remote-deletion-retry`) closes them.
 *
 * @module services/accommodation-unit/unit-deletion.service
 */
import {
    accommodationCalendarExport,
    accommodationMedia,
    accommodationUnitGroups,
    accommodationUnitModel,
    accommodationUnits,
    and,
    asc,
    type DrizzleClient,
    deleteFutureUnitOccupancy,
    eq,
    findFutureUnitOccupancy,
    inArray,
    isNull,
    markUnitCalendarConnections,
    type SelectAccommodationUnit
} from '@repo/db';
import {
    LAST_UNIT_OF_GROUP_REASON,
    PublicationStatusEnum,
    ServiceErrorCode,
    UnitOccupancyTokenSchema
} from '@repo/schemas';
import { getLocalDateString } from '@repo/utils';
import { z } from 'zod';
import { BaseService } from '../../base/base.service';
import { type Actor, type ServiceConfig, ServiceError, type ServiceOutput } from '../../types';
import { entityNotFoundError } from '../../utils/not-found';
import { resolveDeletablePublicId } from '../media/delete-media-asset';
import { recomputeUnitDerivedFields } from './recompute-unit-derived-fields';
import { isOperativeUnit } from './unit-derived-fields';
import {
    type LockedUnitListing,
    lockUnitGroup,
    lockUnitListing,
    unitRefusal
} from './unit-listing-lock';
import { buildUnitOccupancyToken, describeFutureOccupancy } from './unit-occupancy-token';
import { runUnitChange, type UnitChange } from './unit-post-commit';

const DeletionSchema = z.object({
    accommodationId: z.uuid(),
    occupancyToken: UnitOccupancyTokenSchema.optional()
});

/** Which listing, who asks, and the future bookings they say they saw. */
type DeletionInput = {
    readonly actor: Actor;
    readonly accommodationId: string;
    /** The `occupancyToken` of the last refusal. Without it only what has no bookings is deleted. */
    readonly occupancyToken?: string;
};

/** What a deletion tells its caller. */
export interface UnitDeletionResult {
    readonly deleted: true;
}

/** What is about to be deleted, with its rows locked. */
interface DeletionTarget {
    readonly tx: DrizzleClient;
    readonly actor: Actor;
    readonly listing: LockedUnitListing;
    readonly groupId: string;
    /** The id the owner asked to delete: the unit or the group. */
    readonly deletedId: string;
    readonly units: readonly SelectAccommodationUnit[];
    readonly occupancyToken?: string;
    /** Refuse when nothing would be left of the group. */
    readonly keepGroup?: boolean;
}

/**
 * Deletes units and groups. Same permission rule as their edition. The deletion is logical: past
 * occupancy, inquiries, reviews and statistics keep what they had.
 */
export class UnitDeletionService extends BaseService {
    private readonly now: () => Date;

    /**
     * @param config - The service configuration
     * @param deps.now - The clock; tests replace it
     */
    constructor(config: ServiceConfig, deps: { readonly now?: () => Date } = {}) {
        super(config, 'accommodationUnit');
        this.now = deps.now ?? (() => new Date());
    }

    /**
     * Deletes a unit. The last one of a group takes the group with it.
     *
     * @param input.accommodationId - The complex or hotel
     * @param input.unitId - The unit
     * @param input.occupancyToken - The one of the last refusal, to confirm
     * @param input.keepGroup - The owner was not told that the group goes too: refuse if it would
     * @returns The result, or `NOT_FOUND`, `FAMILY_HAS_NO_UNITS`, `LAST_OPERATIVE_UNIT`,
     *   `ALREADY_EXISTS` with the reason `LAST_UNIT_OF_GROUP` (only with `keepGroup`) or
     *   `UNIT_HAS_FUTURE_OCCUPANCY` with its public details
     */
    deleteUnit(
        input: DeletionInput & { readonly unitId: string; readonly keepGroup?: boolean }
    ): Promise<ServiceOutput<UnitDeletionResult>> {
        return this.runWithLoggingAndValidation({
            methodName: 'deleteUnit',
            input,
            schema: DeletionSchema.extend({ unitId: z.uuid(), keepGroup: z.boolean().optional() }),
            execute: ({ accommodationId, unitId, occupancyToken, keepGroup }, actor) =>
                runUnitChange(async (tx) => {
                    const listing = await lockUnitListing({ accommodationId, actor, tx });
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
                    const { groupId } = found;
                    await lockUnitGroup({ accommodationId, groupId, tx });
                    const units = await tx
                        .select()
                        .from(accommodationUnits)
                        .where(isTheUnit)
                        .for('update');
                    if (units.length === 0) {
                        throw entityNotFoundError({ entityName: this.entityName });
                    }
                    return this.apply({
                        tx,
                        actor,
                        listing,
                        groupId,
                        deletedId: unitId,
                        units,
                        occupancyToken,
                        keepGroup
                    });
                })
        });
    }

    /**
     * Deletes a group with all its units, with one single confirmation.
     *
     * @param input.accommodationId - The complex or hotel
     * @param input.groupId - The group
     * @param input.occupancyToken - The one of the last refusal, to confirm
     * @returns As {@link deleteUnit}
     */
    deleteGroup(
        input: DeletionInput & { readonly groupId: string }
    ): Promise<ServiceOutput<UnitDeletionResult>> {
        return this.runWithLoggingAndValidation({
            methodName: 'deleteGroup',
            input,
            schema: DeletionSchema.extend({ groupId: z.uuid() }),
            execute: ({ accommodationId, groupId, occupancyToken }, actor) =>
                runUnitChange(async (tx) => {
                    const listing = await lockUnitListing({ accommodationId, actor, tx });
                    await lockUnitGroup({ accommodationId, groupId, tx });
                    const units = await tx
                        .select()
                        .from(accommodationUnits)
                        .where(
                            and(
                                eq(accommodationUnits.unitGroupId, groupId),
                                isNull(accommodationUnits.deletedAt)
                            )
                        )
                        .orderBy(asc(accommodationUnits.id))
                        .for('update');
                    return this.apply({
                        tx,
                        actor,
                        listing,
                        groupId,
                        deletedId: groupId,
                        units,
                        occupancyToken
                    });
                })
        });
    }

    /** Checks every rule, in this order, and deletes. */
    private async apply(target: DeletionTarget): Promise<UnitChange<UnitDeletionResult>> {
        const { tx, actor, listing, groupId, units, keepGroup } = target;
        const accommodationId = listing.id;
        const unitIds = units.map(({ id }) => id);
        const wasListingPublished = listing.publicationStatus === PublicationStatusEnum.PUBLISHED;

        const live = await accommodationUnitModel.findByAccommodation({ accommodationId, tx });
        const remaining = live.filter(({ id }) => !unitIds.includes(id));
        if (
            wasListingPublished &&
            units.some(isOperativeUnit) &&
            !remaining.some(isOperativeUnit)
        ) {
            throw unitRefusal({
                code: ServiceErrorCode.LAST_OPERATIVE_UNIT,
                message: 'A published listing keeps at least one unit in service'
            });
        }

        // The listing is locked: no other change can add or delete a unit until this one ends.
        const isGroupLeft = remaining.some(({ unitGroupId }) => unitGroupId === groupId);
        if (keepGroup && !isGroupLeft) {
            throw new ServiceError(
                ServiceErrorCode.ALREADY_EXISTS,
                'The unit is the last one of its group',
                undefined,
                LAST_UNIT_OF_GROUP_REASON
            );
        }

        // Read once the rows are held: waiting for them may have crossed midnight.
        const at = this.now();
        const fromDate = getLocalDateString({ instant: at });
        await this.assertOccupancySeen({ ...target, fromDate });

        await deleteFutureUnitOccupancy({ tx, accommodationId, unitIds, fromDate });
        await tx
            .update(accommodationCalendarExport)
            .set({ revokedAt: at, updatedAt: at })
            .where(
                and(
                    eq(accommodationCalendarExport.accommodationId, accommodationId),
                    inArray(accommodationCalendarExport.unitId, unitIds),
                    isNull(accommodationCalendarExport.revokedAt)
                )
            );
        await markUnitCalendarConnections({ tx, listingId: accommodationId, unitIds, at });
        await tx
            .update(accommodationUnits)
            .set({
                status: 'DRAFT',
                storedAt: null,
                deletedAt: at,
                deletedById: actor.id,
                updatedAt: at,
                updatedById: actor.id
            })
            .where(inArray(accommodationUnits.id, unitIds));
        const { hadPhotos } = isGroupLeft
            ? { hadPhotos: false }
            : await discardGroup({ tx, groupId, actorId: actor.id, at });
        await recomputeUnitDerivedFields({ accommodationId, cause: 'COMPOSITION', tx });
        return {
            result: { deleted: true },
            edit: {
                listing,
                actor,
                fields: [
                    'units',
                    ...(isGroupLeft ? [] : (['unitGroups'] as const)),
                    ...(hadPhotos ? (['media'] as const) : [])
                ]
            }
        };
    }

    /** Refuses unless the owner saw every booking there is now, from today on. */
    private async assertOccupancySeen({
        tx,
        listing,
        deletedId,
        units,
        occupancyToken,
        fromDate
    }: DeletionTarget & { readonly fromDate: string }): Promise<void> {
        const days = await findFutureUnitOccupancy({
            tx,
            accommodationId: listing.id,
            unitIds: units.map(({ id }) => id),
            fromDate
        });
        if (days.length === 0) return;
        if (occupancyToken === buildUnitOccupancyToken({ deletedId, days })) return;
        const unitNames = new Map(units.map(({ id, name }) => [id, name]));
        throw unitRefusal({
            code: ServiceErrorCode.UNIT_HAS_FUTURE_OCCUPANCY,
            message: 'There are future bookings the owner has not confirmed',
            details: { ...describeFutureOccupancy({ deletedId, days, unitNames }) }
        });
    }
}

/**
 * Deletes a group and every photo it still has, archived ones included. The files are left to the
 * daily retry, which reads the public id from its column alone: an old row only has it in the URL.
 */
async function discardGroup({
    tx,
    groupId,
    actorId,
    at
}: {
    readonly tx: DrizzleClient;
    readonly groupId: string;
    readonly actorId: string;
    readonly at: Date;
}): Promise<{ readonly hadPhotos: boolean }> {
    await tx
        .update(accommodationUnitGroups)
        .set({ deletedAt: at, deletedById: actorId, updatedAt: at, updatedById: actorId })
        .where(eq(accommodationUnitGroups.id, groupId));
    const { id, url, publicId } = accommodationMedia;
    const photos = await tx
        .update(accommodationMedia)
        .set({ deletedAt: at, remoteDeletionPendingAt: at, updatedAt: at })
        .where(
            and(eq(accommodationMedia.unitGroupId, groupId), isNull(accommodationMedia.deletedAt))
        )
        .returning({ id, url, publicId });
    for (const photo of photos) {
        const resolved = photo.publicId ? null : resolveDeletablePublicId(photo);
        if (!resolved) continue;
        await tx
            .update(accommodationMedia)
            .set({ publicId: resolved })
            .where(eq(accommodationMedia.id, photo.id));
    }
    return { hadPhotos: photos.length > 0 };
}
