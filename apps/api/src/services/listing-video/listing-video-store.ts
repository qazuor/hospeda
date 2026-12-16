/**
 * The venue and experience hosted-video models, seen through the persistence port the
 * own-MP4 service already speaks (HOS-3066).
 *
 * The upload, delete and cleanup logic of `accommodation-video.service.ts` is vertical
 * agnostic: it only ever reaches the database through `VideoAssetStore`. That port names the
 * listing `accommodationId` because accommodation came first (HOS-2033). Renaming it would
 * touch the live accommodation path for no behavioural gain, so the venue and experience
 * models are adapted here instead: `listingId` in, `accommodationId` out, nothing else.
 *
 * @module services/listing-video/listing-video-store
 */
import {
    experienceVideoAssetModel,
    type ListingVideoAssetModel,
    type ListingVideoAssetRow,
    venueVideoAssetModel
} from '@repo/db';
import { VerticalEnum } from '@repo/schemas';
import type {
    VideoAssetRow,
    VideoAssetStore
} from '../accommodation-video/accommodation-video.service';

/** The two verticals whose hosted video lives in a `listing-video-asset` table. */
export type ListingVideoStoreVertical = VerticalEnum.VENUE | VerticalEnum.EXPERIENCE;

/** Maps a listing row to the row the service reads; `null` passes through. */
const toServiceRow = (row: ListingVideoAssetRow | null): VideoAssetRow | null =>
    row === null ? null : { ...row, accommodationId: row.listingId };

/**
 * Adapts one listing video model to the service persistence port.
 *
 * @param model - The vertical's model.
 * @returns The port implementation.
 */
export function toVideoAssetStore(model: ListingVideoAssetModel): VideoAssetStore {
    return {
        reserveSlot: async ({ accommodationId, providerPublicId }) =>
            toServiceRow(await model.reserveSlot({ listingId: accommodationId, providerPublicId })),
        markReady: async (input) => toServiceRow(await model.markReady(input)),
        markFailedAndQueueCleanup: async (input) =>
            toServiceRow(await model.markFailedAndQueueCleanup(input)),
        softDeleteAndQueueCleanup: async ({ id, accommodationId }) =>
            toServiceRow(await model.softDeleteAndQueueCleanup({ id, listingId: accommodationId })),
        markProviderDeleted: (input) => model.markProviderDeleted(input),
        listCleanupBatch: async (input) =>
            (await model.listCleanupBatch(input)).map((row) => ({
                ...row,
                accommodationId: row.listingId
            })),
        recordCleanupAttempt: (input) => model.recordCleanupAttempt(input),
        queueStaleReservations: (input) => model.queueStaleReservations(input)
    };
}

/**
 * The persistence model of each vertical, for reads the port does not cover. Read lazily:
 * the API test setup mocks `@repo/db` module-wide, and an eager read at import time would
 * break every suite that merely loads a route module.
 */
const LISTING_VIDEO_MODELS: Record<ListingVideoStoreVertical, () => ListingVideoAssetModel> = {
    [VerticalEnum.VENUE]: () => venueVideoAssetModel,
    [VerticalEnum.EXPERIENCE]: () => experienceVideoAssetModel
};

/**
 * The hosted-video model of one vertical.
 *
 * @param input.vertical - Venue or experience.
 * @returns Its model.
 */
export function getListingVideoModel(input: {
    readonly vertical: ListingVideoStoreVertical;
}): ListingVideoAssetModel {
    return LISTING_VIDEO_MODELS[input.vertical]();
}

/**
 * The service port of one vertical's hosted video.
 *
 * @param input.vertical - Venue or experience.
 * @returns The adapted store.
 */
export function getListingVideoStore(input: {
    readonly vertical: ListingVideoStoreVertical;
}): VideoAssetStore {
    return toVideoAssetStore(getListingVideoModel(input));
}
