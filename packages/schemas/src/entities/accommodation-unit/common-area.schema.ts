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

/**
 * A common area as the owner submits it.
 */
export const CommonAreaInputSchema = z
    .object({
        /** What kind of shared space it is. */
        kind: z.enum(COMMON_AREA_KINDS),
        /** Name, no leading/trailing spaces, 1 to 80. */
        name: z.string().trim().min(1).max(80),
        /** Optional detail, up to 500. */
        description: z.string().trim().max(500).optional(),
        /** Free-text opening schedule ("de 9 a 21"), up to 120. */
        schedule: z.string().trim().max(120).optional(),
        /** Whether guests pay extra to use it. */
        isPaidExtra: z.boolean().default(false)
    })
    .strict();
export type CommonAreaInput = z.infer<typeof CommonAreaInputSchema>;
