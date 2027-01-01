/**
 * Common area schemas (HOS-55).
 *
 * A common area is a shared space of the whole listing: a pool, a barbecue, a
 * kitchen. The owner names it, may add a description and an opening schedule,
 * and flags whether it costs extra.
 *
 * @module entities/accommodation-unit/common-area
 */
import { z } from 'zod';
import { COMMON_AREA_KINDS } from '../../enums/index.js';

/** The most common areas a listing can have. */
export const MAX_COMMON_AREAS_PER_LISTING = 30;

/**
 * A common area as the owner submits it.
 */
export const CommonAreaInputSchema = z
    .object({
        /** What kind of shared space it is. */
        kind: z.enum(COMMON_AREA_KINDS, {
            message: 'zodError.accommodationCommonArea.kind.invalid'
        }),
        /** Name, no leading/trailing spaces, 1 to 80. */
        name: z
            .string({ message: 'zodError.accommodationCommonArea.name.invalid' })
            .trim()
            .min(1, { message: 'zodError.accommodationCommonArea.name.min' })
            .max(80, { message: 'zodError.accommodationCommonArea.name.max' }),
        /** Optional detail, up to 500. */
        description: z
            .string({ message: 'zodError.accommodationCommonArea.description.invalid' })
            .trim()
            .max(500, { message: 'zodError.accommodationCommonArea.description.max' })
            .optional(),
        /** Free-text opening schedule ("de 9 a 21"), up to 120. */
        schedule: z
            .string({ message: 'zodError.accommodationCommonArea.schedule.invalid' })
            .trim()
            .max(120, { message: 'zodError.accommodationCommonArea.schedule.max' })
            .optional(),
        /** Whether guests pay extra to use it. */
        isPaidExtra: z
            .boolean({ message: 'zodError.accommodationCommonArea.isPaidExtra.invalid' })
            .default(false)
    })
    .strict();
export type CommonAreaInput = z.infer<typeof CommonAreaInputSchema>;
