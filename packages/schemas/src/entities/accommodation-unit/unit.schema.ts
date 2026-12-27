/**
 * Unit schemas (HOS-55).
 *
 * A unit is one real cabin or room. The owner names it and may take it out of
 * service; `status` and the timestamps are written only by the server (billing
 * or publication), never accepted as owner input.
 *
 * @module entities/accommodation-unit/unit
 */
import { z } from 'zod';
import { UNIT_STATUSES } from '../../enums/index.js';

/** The status of a single unit. */
export const UnitStatusSchema = z.enum(UNIT_STATUSES);

/** A unit name: no leading/trailing spaces, 1 to 60. */
export const UnitNameSchema = z.string().trim().min(1).max(60);

/** How many units an alta creates at once, 1 to 50. */
export const UnitCountSchema = z.number().int().min(1).max(50);

/**
 * The owner-editable fields of a unit. `status` and dates are absent: the
 * server owns them.
 */
export const UnitInputSchema = z
    .object({
        name: UnitNameSchema,
        outOfService: z.boolean().default(false)
    })
    .strict();
export type UnitInput = z.infer<typeof UnitInputSchema>;

/**
 * An edit of one unit: only what is sent changes. Written apart from
 * `UnitInputSchema.partial()`, whose default would put back in service a unit
 * the owner is only renaming.
 */
export const UnitUpdateSchema = z
    .object({
        name: UnitNameSchema.optional(),
        outOfService: z.boolean().optional()
    })
    .strict();
export type UnitUpdateInput = z.infer<typeof UnitUpdateSchema>;
