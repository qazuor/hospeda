/**
 * Blocks and frees by hand the nights of one or several units in a single request (HOS-55).
 *
 * @module services/accommodation-unit/unit-occupancy.service
 */
import {
    accommodationOccupancyModel,
    accommodationUnits,
    and,
    asc,
    type DrizzleClient,
    eq,
    inArray,
    isNull,
    withTransaction
} from '@repo/db';
import {
    type AccommodationOccupancy,
    listOccupancyNights,
    PermissionEnum,
    ServiceErrorCode,
    type UnitOccupancyBatchHttpBody,
    UnitOccupancyBatchHttpBodySchema
} from '@repo/schemas';
import { z } from 'zod';
import { BaseService } from '../../base/base.service';
import { type Actor, type ServiceConfig, ServiceError, type ServiceOutput } from '../../types';
import { entityNotFoundError } from '../../utils/not-found';
import { hasPermission } from '../../utils/permission';
import { extractPostgresErrorCause } from '../../utils/postgres-error-cause';
import { lockUnitListing, unitRefusal } from './unit-listing-lock';

/** The keys that keep one row per night and source. The second one goes away in U14.9. */
const OCCUPANCY_UNIQUES: readonly string[] = [
    'accommodationOccupancy_accommodationId_unitId_date_source_uq',
    'accommodationOccupancy_accommodationId_date_source_uq'
];

type NamedUnit = { readonly id: string; readonly name: string };

type BatchInput = UnitOccupancyBatchHttpBody & {
    readonly actor: Actor;
    readonly accommodationId: string;
};

/**
 * Whether a write failed because a night already has a row of that source. The old index counts the
 * nights of the whole listing, so until it goes away two units cannot be blocked on one night.
 */
function isNightTaken(error: unknown): boolean {
    const cause = extractPostgresErrorCause(error);
    return cause?.code === '23505' && OCCUPANCY_UNIQUES.includes(cause.constraint ?? '');
}

/**
 * Builds the refusal of a block over taken nights. It says which units and nights, and nothing
 * else of the rows: they may carry the name of a guest.
 */
function datesTaken({
    units,
    rows
}: {
    readonly units: readonly NamedUnit[];
    readonly rows: readonly AccommodationOccupancy[];
}): ServiceError {
    const taken = units.map(({ id, name }) => ({
        unitId: id,
        name,
        // A night may have a row per source.
        dates: [...new Set(rows.filter((row) => row.unitId === id).map((row) => row.date))]
    }));
    return unitRefusal({
        code: ServiceErrorCode.UNIT_DATES_TAKEN,
        message: 'Some of the units are already taken on those nights',
        details: { units: taken.filter(({ dates }) => dates.length > 0) }
    });
}

/**
 * The manual calendar of the units of a complex or hotel. A unit in draft, stored or out of
 * service can be blocked too. A dorm uses the same rows: blocked means full.
 *
 * Lock order: listing, units by `id`. A calendar sync locks its unit in the same order, so nothing
 * it writes gets between the check of the nights and the insert.
 */
export class UnitOccupancyService extends BaseService {
    constructor(config: ServiceConfig) {
        super(config, 'accommodationUnit');
    }

    /**
     * Blocks or frees a range of nights in every unit named, or in none.
     *
     * - `block` refuses when any night is taken, whoever took it.
     * - `free` removes only what was blocked by hand: a night a synced calendar holds stays taken.
     *
     * @param input.accommodationId - The complex or hotel
     * @param input.unitIds - Its units, up to 300
     * @param input.from - Check-in, the first night
     * @param input.to - Check-out: that night is not touched
     * @param input.action - `block` or `free`
     * @param input.note - Private note of the owner, only when blocking
     * @returns What those units have in the range afterwards, or the refusal
     */
    applyBatch(
        input: BatchInput
    ): Promise<ServiceOutput<{ readonly occupancy: readonly AccommodationOccupancy[] }>> {
        const { accommodationId, unitIds, from, to, action } = input;
        return this.runWithLoggingAndValidation({
            methodName: 'applyBatch',
            input,
            // The note may name a guest, and a failed insert carries it in its text.
            privateLogInput: { accommodationId, units: unitIds?.length, from, to, action },
            schema: UnitOccupancyBatchHttpBodySchema.safeExtend({ accommodationId: z.uuid() }),
            authorize: ({ actor }) => {
                if (hasPermission(actor, PermissionEnum.ACCOMMODATION_OCCUPANCY_MANAGE)) return;
                throw new ServiceError(
                    ServiceErrorCode.FORBIDDEN,
                    'Permission denied: ACCOMMODATION_OCCUPANCY_MANAGE required'
                );
            },
            execute: async (batch, actor) => {
                try {
                    return await withTransaction(async (tx) => {
                        await lockUnitListing({ accommodationId, actor, tx });
                        const units = await this.lockUnits({ ...batch, tx });
                        if (batch.action === 'block') {
                            const rows = await accommodationOccupancyModel.findByUnitsAndRange(
                                batch,
                                tx
                            );
                            if (rows.length > 0) throw datesTaken({ units, rows });
                            await accommodationOccupancyModel.insertManualForUnits(
                                {
                                    accommodationId: batch.accommodationId,
                                    unitIds: batch.unitIds,
                                    dates: listOccupancyNights(batch),
                                    createdById: actor.id,
                                    note: batch.note ?? null
                                },
                                tx
                            );
                        } else {
                            await accommodationOccupancyModel.deleteManualByUnitsAndRange(
                                batch,
                                tx
                            );
                        }
                        return {
                            occupancy: await accommodationOccupancyModel.findByUnitsAndRange(
                                batch,
                                tx
                            )
                        };
                    });
                } catch (error) {
                    if (!isNightTaken(error)) throw error;
                    // The nights of these units were read as free under the locks, so this is the
                    // old index refusing the night of ANOTHER unit. No unit to name.
                    throw datesTaken({ units: [], rows: [] });
                }
            }
        });
    }

    /** Locks the units, always in the same order. One of another listing does not exist. */
    private async lockUnits({
        accommodationId,
        unitIds,
        tx
    }: {
        readonly accommodationId: string;
        readonly unitIds: readonly string[];
        readonly tx: DrizzleClient;
    }): Promise<readonly NamedUnit[]> {
        const units = await tx
            .select({ id: accommodationUnits.id, name: accommodationUnits.name })
            .from(accommodationUnits)
            .where(
                and(
                    inArray(accommodationUnits.id, [...unitIds]),
                    eq(accommodationUnits.accommodationId, accommodationId),
                    isNull(accommodationUnits.deletedAt)
                )
            )
            .orderBy(asc(accommodationUnits.id))
            .for('update');
        if (units.length !== unitIds.length) {
            throw entityNotFoundError({ entityName: this.entityName });
        }
        return units;
    }
}
