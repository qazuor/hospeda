/**
 * What the owner sends and receives when deleting a unit or a unit group (HOS-4475).
 *
 * @module entities/accommodation-unit/unit-deletion
 */
import { z } from 'zod';
import { OccupancySourceEnumSchema } from '../../enums/index.js';
import { OccupancyDateSchema } from '../accommodation-occupancy/accommodation-occupancy-date.schema.js';

/** How many ranges the `UNIT_HAS_FUTURE_OCCUPANCY` refusal lists. Its `total` counts them all. */
export const MAX_FUTURE_OCCUPANCY_RANGES = 20;

/** Digest of the future occupancy the owner was shown. Opaque: only sent back to confirm. */
export const UnitOccupancyTokenSchema = z
    .string({ message: 'zodError.accommodationUnit.occupancyToken.invalid' })
    .regex(/^[0-9a-f]{64}$/, { message: 'zodError.accommodationUnit.occupancyToken.invalid' });

/** Query of `DELETE /units/:unitId` and `DELETE /unit-groups/:groupId`. */
export const UnitDeletionQuerySchema = z.object({
    occupancyToken: UnitOccupancyTokenSchema.optional()
});
export type UnitDeletionQuery = z.infer<typeof UnitDeletionQuerySchema>;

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
