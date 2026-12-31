/**
 * What the owner's routes for the photos of a unit group receive and answer (HOS-55).
 *
 * @module entities/accommodation-unit/unit-photo-http
 */
import { z } from 'zod';
import {
    AccommodationCoverAddPayloadSchema,
    AccommodationMediaSchema
} from '../accommodation/subtypes/accommodation.media.schema.js';

/** Body of `POST /unit-groups/:groupId/media`: an image already uploaded to the listing. */
export const UnitGroupPhotoHttpBodySchema = AccommodationCoverAddPayloadSchema.strict();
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

/** Path parameters of `POST /unit-groups/:groupId/media/:mediaId/restore`. */
export const UnitGroupPhotoHttpParamsSchema = z.object({
    id: z.uuid(),
    groupId: z.uuid(),
    mediaId: z.uuid()
});

/** A photo of a unit group. The visible one with the lowest `sortOrder` is the group's cover. */
export const OwnerUnitGroupPhotoSchema = z.object({
    media: AccommodationMediaSchema.extend({ unitGroupId: z.uuid() })
});
export type OwnerUnitGroupPhoto = z.infer<typeof OwnerUnitGroupPhotoSchema>;

/**
 * Answer of `GET /unit-groups/:groupId/media`: every visible photo of the group in order, in any
 * moderation state, and the maximum of the owner's plan per group. All of them count against it.
 * The archived ones travel apart, and no public read has them.
 */
export const OwnerUnitGroupPhotosSchema = z.object({
    media: z.array(OwnerUnitGroupPhotoSchema.shape.media),
    /** `null` when the plan has no maximum, `0` when it does not include photos of units. */
    maxPhotos: z.number().int().nonnegative().nullable(),
    /** The archived photos the owner may restore. Absent when the group has none. */
    archivedMedia: z.array(OwnerUnitGroupPhotoSchema.shape.media).optional()
});
export type OwnerUnitGroupPhotos = z.infer<typeof OwnerUnitGroupPhotosSchema>;
