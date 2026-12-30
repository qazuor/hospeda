/**
 * The common areas of a complex or hotel: the pool, the barbecue, the kitchen (HOS-55).
 *
 * Their photos are photos of the general gallery with a label. An area derives no value of the
 * listing, so nothing is recomputed here.
 *
 * @module services/accommodation-unit/accommodation-common-area.service
 */
import {
    type AccommodationCommonAreaModel,
    accommodationCommonAreaModel,
    accommodationMedia,
    accommodationMediaModel,
    accommodations,
    and,
    eq,
    isNull,
    type SelectAccommodationCommonArea,
    withTransaction
} from '@repo/db';
import {
    type CommonAreaInput,
    CommonAreaInputSchema,
    type CommonAreaPatch,
    CommonAreaPatchSchema,
    ServiceErrorCode
} from '@repo/schemas';
import { z } from 'zod';
import { BaseService } from '../../base/base.service';
import { type Actor, type ServiceConfig, ServiceError, type ServiceOutput } from '../../types';
import { entityNotFoundError } from '../../utils/not-found';
import { ACCOMMODATION_ENTITY_NAME } from '../entity-names';
import { canReadUnits } from './accommodation-unit-read.service';
import { lockCommonArea, readPhotoCommonAreaId } from './photo-owner';
import { lockUnitListing, unitRefusal } from './unit-listing-lock';
import { runUnitChange } from './unit-post-commit';

/** The most live common areas a listing may have. */
export const MAX_COMMON_AREAS_PER_LISTING = 30;

/** The most photos one read of the model returns. */
const MAX_PHOTOS_READ = 200;

const ListingSchema = z.object({ accommodationId: z.uuid() });
const AreaSchema = ListingSchema.extend({ areaId: z.uuid() });

type ListingInput = { readonly actor: Actor; readonly accommodationId: string };
type AreaInput = ListingInput & { readonly areaId: string };

/** A common area and its visible photos, in the order of the gallery. */
export interface CommonAreaWithPhotos {
    readonly area: SelectAccommodationCommonArea;
    readonly mediaIds: readonly string[];
}

/** The common areas of a listing. Every change takes the lock of the listing first. */
export class AccommodationCommonAreaService extends BaseService {
    private readonly areaModel: AccommodationCommonAreaModel;

    constructor(
        config: ServiceConfig,
        models?: { readonly areaModel?: AccommodationCommonAreaModel }
    ) {
        super(config, 'accommodationCommonArea');
        this.areaModel = models?.areaModel ?? accommodationCommonAreaModel;
    }

    /**
     * Lists the live areas of a complex or hotel, with their photos.
     *
     * @param input.accommodationId - The complex or hotel
     * @returns The areas in order; `NOT_FOUND` when the listing is missing or of somebody else,
     *   and `FAMILY_HAS_NO_UNITS` when it is a common one
     */
    list(
        input: ListingInput
    ): Promise<ServiceOutput<{ readonly commonAreas: readonly CommonAreaWithPhotos[] }>> {
        return this.runWithLoggingAndValidation({
            methodName: 'list',
            input,
            schema: ListingSchema,
            execute: ({ accommodationId }, actor) =>
                withTransaction(async (tx) => {
                    const [listing] = await tx
                        .select({ ownerId: accommodations.ownerId, family: accommodations.family })
                        .from(accommodations)
                        .where(
                            and(
                                eq(accommodations.id, accommodationId),
                                isNull(accommodations.deletedAt)
                            )
                        );
                    if (!listing || !canReadUnits({ actor, listing }))
                        throw entityNotFoundError({ entityName: ACCOMMODATION_ENTITY_NAME });
                    if (listing.family === 'SINGLE') {
                        throw unitRefusal({
                            code: ServiceErrorCode.FAMILY_HAS_NO_UNITS,
                            message: 'A common listing has no common areas'
                        });
                    }
                    const areas = await this.areaModel.findByAccommodation({ accommodationId, tx });
                    const { items } = await accommodationMediaModel.findByAccommodation({
                        accommodationId,
                        owner: 'listing',
                        state: 'visible',
                        pageSize: MAX_PHOTOS_READ,
                        tx
                    });
                    return {
                        commonAreas: areas.map((area) => ({
                            area,
                            mediaIds: items
                                .filter((photo) => readPhotoCommonAreaId({ photo }) === area.id)
                                .map(({ id }) => id)
                        }))
                    };
                })
        });
    }

    /**
     * Creates an area, last in the order.
     *
     * @param input.accommodationId - The complex or hotel
     * @param input.data - The area
     * @returns The area, or the refusal: `VALIDATION_ERROR` when the listing already has 30
     */
    create(
        input: ListingInput & { readonly data: CommonAreaInput }
    ): Promise<ServiceOutput<SelectAccommodationCommonArea>> {
        return this.runWithLoggingAndValidation({
            methodName: 'create',
            input,
            schema: ListingSchema.extend({ data: CommonAreaInputSchema }),
            execute: ({ accommodationId, data }, actor) =>
                runUnitChange(async (tx) => {
                    const listing = await lockUnitListing({ accommodationId, actor, tx });
                    const areas = await this.areaModel.findByAccommodation({ accommodationId, tx });
                    if (areas.length >= MAX_COMMON_AREAS_PER_LISTING) {
                        throw new ServiceError(
                            ServiceErrorCode.VALIDATION_ERROR,
                            `A listing can have at most ${MAX_COMMON_AREAS_PER_LISTING} common areas`
                        );
                    }
                    const area = await this.areaModel.create(
                        {
                            ...data,
                            accommodationId,
                            description: data.description || null,
                            schedule: data.schedule || null,
                            sortOrder: (areas.at(-1)?.sortOrder ?? -1) + 1,
                            createdById: actor.id,
                            updatedById: actor.id
                        },
                        tx
                    );
                    return {
                        result: area,
                        edit: { listing, actor, fields: ['commonAreas'] }
                    };
                })
        });
    }

    /**
     * Edits an area. What is not sent stays as it was, and a request that changes nothing writes
     * nothing.
     *
     * @param input.accommodationId - The complex or hotel
     * @param input.areaId - The area
     * @param input.data - What changes; `null` clears a text
     * @returns The area, or the refusal
     */
    patch(
        input: AreaInput & { readonly data: CommonAreaPatch }
    ): Promise<ServiceOutput<SelectAccommodationCommonArea>> {
        return this.runWithLoggingAndValidation({
            methodName: 'patch',
            input,
            schema: AreaSchema.extend({ data: CommonAreaPatchSchema }),
            execute: ({ accommodationId, areaId, data }, actor) =>
                runUnitChange(async (tx) => {
                    const listing = await lockUnitListing({ accommodationId, actor, tx });
                    const saved = await lockCommonArea({ accommodationId, areaId, tx });
                    const { description, schedule, ...rest } = data;
                    const changes = Object.fromEntries(
                        Object.entries({
                            ...rest,
                            description: description === '' ? null : description,
                            schedule: schedule === '' ? null : schedule
                        }).filter(
                            ([key, value]) =>
                                value !== undefined &&
                                value !== saved[key as keyof SelectAccommodationCommonArea]
                        )
                    );
                    if (Object.keys(changes).length === 0) return { result: saved, edit: null };
                    const updated = await this.areaModel.update(
                        { id: areaId, accommodationId, deletedAt: null },
                        { ...changes, updatedAt: new Date(), updatedById: actor.id },
                        tx
                    );
                    if (!updated) throw entityNotFoundError({ entityName: this.entityName });
                    return {
                        result: updated,
                        edit: { listing, actor, fields: ['commonAreas'] }
                    };
                })
        });
    }

    /**
     * Deletes an area. Its photos, archived ones too, stay in the general gallery without the
     * label: same order, same cover, same count.
     *
     * @param input.accommodationId - The complex or hotel
     * @param input.areaId - The area
     * @returns The id of the deleted area, or the refusal
     */
    remove(input: AreaInput): Promise<ServiceOutput<{ readonly id: string }>> {
        return this.runWithLoggingAndValidation({
            methodName: 'remove',
            input,
            schema: AreaSchema,
            execute: ({ accommodationId, areaId }, actor) =>
                runUnitChange(async (tx) => {
                    const listing = await lockUnitListing({ accommodationId, actor, tx });
                    await lockCommonArea({ accommodationId, areaId, tx });
                    await tx
                        .update(accommodationMedia)
                        .set({ commonAreaId: null })
                        .where(
                            and(
                                eq(accommodationMedia.accommodationId, accommodationId),
                                eq(accommodationMedia.commonAreaId, areaId)
                            )
                        );
                    await this.areaModel.softDelete({ id: areaId }, actor.id, tx);
                    return {
                        result: { id: areaId },
                        edit: { listing, actor, fields: ['commonAreas'] }
                    };
                })
        });
    }
}
