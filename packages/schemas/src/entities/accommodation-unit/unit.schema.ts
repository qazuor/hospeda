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
export const UnitNameSchema = z
    .string({ message: 'zodError.accommodationUnit.name.invalid' })
    .trim()
    .min(1, { message: 'zodError.accommodationUnit.name.min' })
    .max(60, { message: 'zodError.accommodationUnit.name.max' });

/** How many units an alta creates at once, 1 to 50. */
export const UnitCountSchema = z
    .number({ message: 'zodError.accommodationUnit.count.invalid' })
    .int({ message: 'zodError.accommodationUnit.count.invalid' })
    .min(1, { message: 'zodError.accommodationUnit.count.min' })
    .max(50, { message: 'zodError.accommodationUnit.count.max' });

/**
 * The owner-editable fields of a unit. `status` and dates are absent: the
 * server owns them.
 */
export const UnitInputSchema = z
    .object({
        name: UnitNameSchema,
        outOfService: z
            .boolean({ message: 'zodError.accommodationUnit.outOfService.invalid' })
            .default(false)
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
        outOfService: z
            .boolean({ message: 'zodError.accommodationUnit.outOfService.invalid' })
            .optional()
    })
    .strict();
export type UnitUpdateInput = z.infer<typeof UnitUpdateSchema>;
