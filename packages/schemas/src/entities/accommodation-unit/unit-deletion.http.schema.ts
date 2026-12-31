/**
 * What the owner sends and receives when deleting a unit or a unit group (HOS-4475).
 *
 * @module entities/accommodation-unit/unit-deletion
 */
import { z } from 'zod';
import { createBooleanQueryParam } from '../../common/boolean-params.js';
import { OccupancySourceEnumSchema } from '../../enums/index.js';
import { OccupancyDateSchema } from '../accommodation-occupancy/accommodation-occupancy-date.schema.js';

/** How many ranges the `UNIT_HAS_FUTURE_OCCUPANCY` refusal lists. Its `total` counts them all. */
export const MAX_FUTURE_OCCUPANCY_RANGES = 20;

/** Digest of the future occupancy the owner was shown. Opaque: only sent back to confirm. */
export const UnitOccupancyTokenSchema = z
    .string({ message: 'zodError.accommodationUnit.occupancyToken.invalid' })
    .regex(/^[0-9a-f]{64}$/, { message: 'zodError.accommodationUnit.occupancyToken.invalid' });

/**
 * `reason` of the 409 `ALREADY_EXISTS` that a deletion with `keepGroup` answers when the unit is
 * the last one of its group.
 */
export const LAST_UNIT_OF_GROUP_REASON = 'LAST_UNIT_OF_GROUP';

/** What confirms the deletion of a unit or of a group. */
export const UnitDeletionQuerySchema = z.object({
    occupancyToken: UnitOccupancyTokenSchema.optional()
});
export type UnitDeletionQuery = z.infer<typeof UnitDeletionQuerySchema>;

/** Query of the owner's `DELETE /units/:unitId`. */
export const OwnerUnitDeletionQuerySchema = UnitDeletionQuerySchema.extend({
    keepGroup: createBooleanQueryParam(
        'Refuse with 409 LAST_UNIT_OF_GROUP, instead of deleting the group too, when the unit is the last one of its group'
    )
});
export type OwnerUnitDeletionQuery = z.infer<typeof OwnerUnitDeletionQuerySchema>;

/** Consecutive occupied nights of one unit that came from one source. No data of the guest. */
export const FutureOccupancyRangeSchema = z.object({
    unitId: z.uuid(),
    /** Name of the unit. */
    name: z.string(),
    source: OccupancySourceEnumSchema,
    /** First occupied night. */
    from: OccupancyDateSchema,
    /** Check-out: the day after the last occupied night. */
    to: OccupancyDateSchema
});
export type FutureOccupancyRange = z.infer<typeof FutureOccupancyRangeSchema>;

/** Public `details` of the 409 `UNIT_HAS_FUTURE_OCCUPANCY`. */
export const UnitFutureOccupancyDetailsSchema = z.object({
    /** The first ones by date. */
    ranges: z.array(FutureOccupancyRangeSchema).max(MAX_FUTURE_OCCUPANCY_RANGES),
    /** How many ranges there are, also the ones left out. */
    total: z.number().int().min(1),
    occupancyToken: UnitOccupancyTokenSchema
});
export type UnitFutureOccupancyDetails = z.infer<typeof UnitFutureOccupancyDetailsSchema>;

/** Answer of both deletions. */
export const UnitDeletionResponseSchema = z.object({ deleted: z.literal(true) });
