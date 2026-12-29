/**
 * What the owner's routes for the common areas of a complex or hotel receive and answer (HOS-55).
 *
 * @module entities/accommodation-unit/common-area-http
 */
import { z } from 'zod';
import { COMMON_AREA_KINDS } from '../../enums/index.js';
import { CommonAreaInputSchema } from './common-area.schema.js';

/** Path of a common area. */
export const CommonAreaHttpParamsSchema = z.object({
    id: z.uuid({ message: 'zodError.common.id.invalidUuid' }),
    areaId: z.uuid({ message: 'zodError.common.id.invalidUuid' })
});

const { kind, name, description, schedule, isPaidExtra } = CommonAreaInputSchema.shape;

/** Body of `PATCH /common-areas/:areaId`: only what changes. `null` clears a text. */
export const CommonAreaPatchSchema = z
    .object({
        kind: kind.optional(),
        name: name.optional(),
        description: description.nullable(),
        schedule: schedule.nullable(),
        // Without the default of the creation: leaving it out must not turn it off.
        isPaidExtra: isPaidExtra.unwrap().optional()
    })
    .strict();
export type CommonAreaPatch = z.infer<typeof CommonAreaPatchSchema>;

/** A common area, as its owner sees it. */
export const OwnerCommonAreaSchema = z.object({
    id: z.uuid(),
    kind: z.enum(COMMON_AREA_KINDS),
    name: z.string(),
    description: z.string().nullable(),
    schedule: z.string().nullable(),
    isPaidExtra: z.boolean(),
    sortOrder: z.number().int()
});
export type OwnerCommonArea = z.infer<typeof OwnerCommonAreaSchema>;

/** Answer of `GET /common-areas`: the areas in order, each with its visible photos in order. */
export const OwnerCommonAreasSchema = z.object({
    commonAreas: z.array(OwnerCommonAreaSchema.extend({ mediaIds: z.array(z.uuid()) }))
});
export type OwnerCommonAreas = z.infer<typeof OwnerCommonAreasSchema>;
