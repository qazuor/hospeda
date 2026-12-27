/**
 * What the owner's routes for the photos of a unit group receive and answer (HOS-55).
 *
 * @module entities/accommodation-unit/unit-photo-http
 */
import { z } from 'zod';
import {
    AccommodationMediaAddPayloadSchema,
    AccommodationMediaSchema
} from '../accommodation/subtypes/accommodation.media.schema.js';

/** Body of `POST /unit-groups/:groupId/media`: an image already uploaded to the listing. */
export const UnitGroupPhotoHttpBodySchema = AccommodationMediaAddPayloadSchema.strict();
export type UnitGroupPhotoHttpBody = z.infer<typeof UnitGroupPhotoHttpBodySchema>;

/** Body of `PUT /unit-groups/:groupId/media/order`, and its answer: every visible photo, once. */
export const UnitGroupPhotoOrderHttpSchema = z
    .object({
        mediaIds: z.array(z.uuid({ message: 'zodError.accommodationUnitGroup.mediaIds.invalid' }), {
            message: 'zodError.accommodationUnitGroup.mediaIds.invalid'
        })
    })
    .strict();
export type UnitGroupPhotoOrderHttp = z.infer<typeof UnitGroupPhotoOrderHttpSchema>;

/** A photo of a unit group. The visible one with the lowest `sortOrder` is the group's cover. */
export const OwnerUnitGroupPhotoSchema = z.object({
    media: AccommodationMediaSchema.extend({ unitGroupId: z.uuid() })
});
export type OwnerUnitGroupPhoto = z.infer<typeof OwnerUnitGroupPhotoSchema>;
