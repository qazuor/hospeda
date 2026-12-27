/**
 * Adds and orders the photos of a unit group (HOS-55). All its units show the same ones, and the
 * visible photo with the lowest `sort_order` is the cover of the group.
 *
 * They live in `accommodation_media` next to the photos of the listing, but have their own order
 * and their own cap, and never represent the listing. Removing one goes through
 * `AccommodationService.removeMedia`, like any other photo.
 *
 * @module services/accommodation-unit/unit-group-media
 */
import { type AccommodationMediaModel, accommodationMediaModel, withTransaction } from '@repo/db';
import {
    LimitKeyEnum,
    type OwnerUnitGroupPhoto,
    ServiceErrorCode,
    type UnitGroupPhotoHttpBody,
    UnitGroupPhotoHttpBodySchema
} from '@repo/schemas';
import { z } from 'zod';
import { BaseService } from '../../base/base.service';
import { type Actor, type ServiceConfig, ServiceError, type ServiceOutput } from '../../types';
import { resolveDefaultMediaModerationState } from '../../utils/administrative-authorization';
import { recordListingSubEntityEdit } from '../listing/listing-owner-act';
import { assertSupportEditContentOnly } from '../listing/listing-support-edit';
import { assertPhotoRoom } from '../media/assert-photo-room';
import { lockUnitGroup, lockUnitListing } from './unit-listing-lock';

const GroupSchema = z.object({ accommodationId: z.uuid(), groupId: z.uuid() });

type GroupInput = {
    readonly actor: Actor;
    /** The complex or hotel. */
    readonly accommodationId: string;
    readonly groupId: string;
};

/** The models of the service; tests replace them. */
export interface AccommodationUnitGroupMediaServiceModels {
    readonly mediaModel: AccommodationMediaModel;
}

/** The most rows one read of the model returns. */
const MAX_PHOTOS_READ = 200;

/**
 * The photos of the unit groups of a complex or hotel. Every operation locks the listing and then
 * the group, so the count, the order and the cap it reads cannot change under it.
 */
export class AccommodationUnitGroupMediaService extends BaseService {
    private readonly mediaModel: AccommodationMediaModel;

    constructor(config: ServiceConfig, models?: Partial<AccommodationUnitGroupMediaServiceModels>) {
        super(config, 'accommodationMedia');
        this.mediaModel = models?.mediaModel ?? accommodationMediaModel;
    }

    /**
     * Registers an image already uploaded as the last photo of a group.
     *
     * @param input.accommodationId - The complex or hotel
     * @param input.groupId - The group
     * @param input.media - The image and its texts
     * @param input.maxPhotos - The `max_photos_per_unit` of the listing's owner
     * @returns The photo, or the refusal: `LIMIT_REACHED` when the group is full
     */
    add(
        input: GroupInput & {
            readonly media: UnitGroupPhotoHttpBody;
            readonly maxPhotos: number;
        }
    ): Promise<ServiceOutput<OwnerUnitGroupPhoto>> {
        return this.runWithLoggingAndValidation({
            methodName: 'add',
            input,
            schema: GroupSchema.extend({
                media: UnitGroupPhotoHttpBodySchema,
                maxPhotos: z.number()
            }),
            execute: ({ accommodationId, groupId, media, maxPhotos }, actor) =>
                withTransaction(async (tx) => {
                    const listing = await lockUnitListing({ accommodationId, actor, tx });
                    await lockUnitGroup({ accommodationId, groupId, tx });
                    // ACC:15: whoever edits as support never decides a moderation state.
                    assertSupportEditContentOnly({ data: { media } });

                    // The cover of the group counts too: it is one more of its photos.
                    const { items, total } = await this.mediaModel.findByAccommodation({
                        accommodationId,
                        owner: { unitGroupId: groupId },
                        state: 'visible',
                        pageSize: MAX_PHOTOS_READ,
                        tx
                    });
                    assertPhotoRoom({
                        limitKey: LimitKeyEnum.MAX_PHOTOS_PER_UNIT,
                        used: total,
                        max: maxPhotos
                    });

                    const row = {
                        ...media,
                        accommodationId,
                        unitGroupId: groupId,
                        moderationState:
                            media.moderationState ?? resolveDefaultMediaModerationState(),
                        state: 'visible' as const,
                        isFeatured: false,
                        sortOrder: Math.max(-1, ...items.map(({ sortOrder }) => sortOrder)) + 1,
                        uploadedById: actor.id
                    };
                    const created = await this.mediaModel.create(row, tx);
                    await recordListingSubEntityEdit({
                        entityType: 'accommodation',
                        listing,
                        actor,
                        field: 'media',
                        ctx: { tx }
                    });
                    return { media: { ...created, unitGroupId: groupId } };
                })
        });
    }

    /**
     * Orders the photos of a group. The first one becomes its cover.
     *
     * @param input.accommodationId - The complex or hotel
     * @param input.groupId - The group
     * @param input.mediaIds - Every visible photo of the group, once, in the new order
     * @returns The ids in the order they were left, or the refusal
     */
    reorder(
        input: GroupInput & { readonly mediaIds: readonly string[] }
    ): Promise<ServiceOutput<{ readonly mediaIds: string[] }>> {
        return this.runWithLoggingAndValidation({
            methodName: 'reorder',
            input,
            schema: GroupSchema.extend({ mediaIds: z.array(z.uuid()) }),
            execute: ({ accommodationId, groupId, mediaIds }, actor) =>
                withTransaction(async (tx) => {
                    const listing = await lockUnitListing({ accommodationId, actor, tx });
                    await lockUnitGroup({ accommodationId, groupId, tx });
                    const { items } = await this.mediaModel.findByAccommodation({
                        accommodationId,
                        owner: { unitGroupId: groupId },
                        state: 'visible',
                        pageSize: MAX_PHOTOS_READ,
                        tx
                    });
                    const asked = new Set(mediaIds);
                    if (mediaIds.length !== items.length || !items.every(({ id }) => asked.has(id)))
                        throw new ServiceError(
                            ServiceErrorCode.VALIDATION_ERROR,
                            'mediaIds: must name every visible photo of the group exactly once'
                        );
                    const savedOrder = new Map<string, number>(
                        items.map(({ id, sortOrder }) => [id, sortOrder])
                    );
                    const moved = [...mediaIds.entries()].filter(
                        ([sortOrder, id]) => savedOrder.get(id) !== sortOrder
                    );
                    for (const [sortOrder, id] of moved) {
                        await this.mediaModel.update({ id }, { sortOrder }, tx);
                    }
                    if (moved.length > 0)
                        await recordListingSubEntityEdit({
                            entityType: 'accommodation',
                            listing,
                            actor,
                            field: 'media',
                            ctx: { tx }
                        });
                    return { mediaIds };
                })
        });
    }
}
