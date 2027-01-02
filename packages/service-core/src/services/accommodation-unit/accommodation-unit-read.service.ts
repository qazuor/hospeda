/**
 * Reads the groups and units of a complex or hotel for the screens of its owner (HOS-55).
 *
 * @module services/accommodation-unit/accommodation-unit-read.service
 */
import {
    accommodationMediaModel,
    accommodations,
    accommodationUnitGroupModel,
    accommodationUnitModel,
    and,
    type DrizzleClient,
    eq,
    isNull,
    type SelectAccommodationUnit,
    withTransaction
} from '@repo/db';
import {
    type AccommodationFamily,
    type OwnerUnitGroupPhotos,
    PermissionEnum,
    ServiceErrorCode,
    type UnitNoun
} from '@repo/schemas';
import { z } from 'zod';
import { BaseService } from '../../base/base.service';
import type { Actor, ServiceConfig, ServiceOutput } from '../../types';
import { hasPermission } from '../../utils';
import { entityNotFoundError } from '../../utils/not-found';
import { checkCanEditContent } from '../accommodation/accommodation.content-permission';
import { ACCOMMODATION_ENTITY_NAME } from '../entity-names';
import type { CreatedUnitGroup } from './accommodation-unit-group.service';
import { readPhotoUnitGroupId } from './photo-owner';
import { readAmenityIdsByUnitGroup } from './unit-group-amenities';
import {
    type LockedUnitListing,
    lockUnitListing,
    UNIT_GROUP_ENTITY_NAME,
    unitRefusal
} from './unit-listing-lock';
import { resolveUnitGroupMissing, type UnitGroupMissing } from './unit-readiness';

/** A group of a listing, with its units, its cover and what it still needs. */
export interface OwnedUnitGroup extends CreatedUnitGroup {
    /** Address of its first visible photo, or `null` when it has none. */
    readonly coverUrl: string | null;
    /** What keeps its units from being published. Empty when it is complete. */
    readonly missing: readonly UnitGroupMissing[];
}

/** The units of a listing, and how many units the owner publishes among all of the same family. */
export interface OwnedUnits {
    readonly ownerId: string;
    readonly family: Exclude<AccommodationFamily, 'SINGLE'>;
    readonly unitNoun: UnitNoun;
    readonly plannedUnitCount: number | null;
    /** The live groups, in order, each with its live units in any status. */
    readonly groups: readonly OwnedUnitGroup[];
    /** What the owner's cap counts, this listing included. */
    readonly publishedUnits: number;
}

/**
 * Whether the actor may see the units and the common areas: the owner, an inspector, or whoever may
 * edit them.
 *
 * @param input.actor - Who asks
 * @param input.listing - The complex or hotel
 */
export function canReadUnits({
    actor,
    listing
}: {
    readonly actor: Actor;
    readonly listing: { readonly ownerId: string };
}): boolean {
    if (listing.ownerId === actor.id) return true;
    if (hasPermission(actor, PermissionEnum.ACCOMMODATION_VIEW_ALL)) return true;
    try {
        checkCanEditContent(actor, listing);
        return true;
    } catch {
        return false;
    }
}

/** The most rows one read of the media model returns. */
const MAX_PHOTOS_READ = 200;

/**
 * Reads a complex or hotel without locking it, with the same refusals as {@link lockUnitListing}.
 *
 * @param input.accommodationId - The complex or hotel
 * @param input.actor - Who reads it
 * @param input.tx - Transaction client
 * @throws {ServiceError} `NOT_FOUND` when it is missing, deleted or of somebody else, and
 *   `FAMILY_HAS_NO_UNITS` when it is a common listing
 */
export async function readUnitListing({
    accommodationId,
    actor,
    tx
}: {
    readonly accommodationId: string;
    readonly actor: Actor;
    readonly tx: DrizzleClient;
}): Promise<Pick<OwnedUnits, 'ownerId' | 'family' | 'unitNoun' | 'plannedUnitCount'>> {
    const [listing] = await tx
        .select({
            ownerId: accommodations.ownerId,
            family: accommodations.family,
            unitNoun: accommodations.unitNoun,
            plannedUnitCount: accommodations.plannedUnitCount
        })
        .from(accommodations)
        .where(and(eq(accommodations.id, accommodationId), isNull(accommodations.deletedAt)));
    if (!listing || !canReadUnits({ actor, listing }))
        throw entityNotFoundError({ entityName: ACCOMMODATION_ENTITY_NAME });
    const { family, unitNoun } = listing;
    if (family === 'SINGLE' || unitNoun === null) {
        throw unitRefusal({
            code: ServiceErrorCode.FAMILY_HAS_NO_UNITS,
            message: 'A common listing has no units'
        });
    }
    return { ...listing, family, unitNoun };
}

/** The owner's read of the units. It takes no lock: every change takes its own. */
export class AccommodationUnitReadService extends BaseService {
    constructor(config: ServiceConfig) {
        super(config, 'accommodationUnit');
    }

    /**
     * Answers whose is a complex or hotel the actor may edit, for a change that takes the
     * publication lock of its owner: that lock goes before the listing, so the owner must be known
     * first. The caller checks again under its own lock.
     *
     * @param input.accommodationId - The complex or hotel
     * @returns The listing, or the same refusals as any change to its units
     */
    readEditable(input: {
        readonly actor: Actor;
        readonly accommodationId: string;
    }): Promise<ServiceOutput<LockedUnitListing>> {
        return this.runWithLoggingAndValidation({
            methodName: 'readEditable',
            input,
            schema: z.object({ accommodationId: z.uuid() }),
            execute: ({ accommodationId }, actor) =>
                withTransaction((tx) => lockUnitListing({ accommodationId, actor, tx }))
        });
    }

    /**
     * Lists the groups and units of a complex or hotel.
     *
     * @param input.accommodationId - The complex or hotel
     * @returns Its units; `NOT_FOUND` when it is missing, deleted or of somebody else, and
     *   `FAMILY_HAS_NO_UNITS` when it is a common listing
     */
    list(input: {
        readonly actor: Actor;
        readonly accommodationId: string;
    }): Promise<ServiceOutput<OwnedUnits>> {
        return this.runWithLoggingAndValidation({
            methodName: 'list',
            input,
            schema: z.object({ accommodationId: z.uuid() }),
            execute: ({ accommodationId }, actor) =>
                withTransaction(async (tx) => {
                    const { ownerId, family, unitNoun, plannedUnitCount } = await readUnitListing({
                        accommodationId,
                        actor,
                        tx
                    });
                    const groups = await accommodationUnitGroupModel.findByAccommodation({
                        accommodationId,
                        tx
                    });
                    const units = await accommodationUnitModel.findByAccommodation({
                        accommodationId,
                        tx
                    });
                    const amenityIds = await readAmenityIdsByUnitGroup({
                        unitGroupIds: groups.map(({ id }) => id),
                        tx
                    });
                    const photos = await accommodationMediaModel.findByAccommodations({
                        accommodationIds: [accommodationId],
                        owner: 'all',
                        state: 'visible',
                        tx
                    });
                    // The photos come in the owner's order: the cover of a group is the first one
                    // guests can see. One in review still counts as a photo to publish.
                    const withPhoto = new Set<string>();
                    const covers = new Map<string, string>();
                    for (const photo of photos.get(accommodationId) ?? []) {
                        const groupId = readPhotoUnitGroupId({ photo });
                        if (groupId === null) continue;
                        withPhoto.add(groupId);
                        if (photo.moderationState === 'APPROVED' && !covers.has(groupId))
                            covers.set(groupId, photo.url);
                    }
                    const unitsOf = (groupId: string): readonly SelectAccommodationUnit[] =>
                        units.filter(({ unitGroupId }) => unitGroupId === groupId);
                    return {
                        ownerId,
                        family,
                        unitNoun,
                        plannedUnitCount,
                        groups: groups.map((group) => ({
                            group,
                            units: unitsOf(group.id),
                            amenityIds: amenityIds.get(group.id) ?? [],
                            coverUrl: covers.get(group.id) ?? null,
                            missing: resolveUnitGroupMissing({
                                group,
                                hasVisiblePhoto: withPhoto.has(group.id)
                            })
                        })),
                        publishedUnits: await accommodationUnitModel.countUsingCap({
                            ownerId,
                            family,
                            tx
                        })
                    };
                })
        });
    }

    /**
     * Lists the visible photos of one group, in any moderation state: the ones its cap counts.
     *
     * @param input.accommodationId - The complex or hotel
     * @param input.groupId - The group, which has to be of that listing
     * @returns Its photos in order; `NOT_FOUND` when the listing or the group is missing, deleted
     *   or of somebody else
     */
    listGroupPhotos(input: {
        readonly actor: Actor;
        readonly accommodationId: string;
        readonly groupId: string;
        /** Which photos: the visible ones by default, or the archived ones. */
        readonly state?: 'visible' | 'archived';
    }): Promise<ServiceOutput<OwnerUnitGroupPhotos['media']>> {
        return this.runWithLoggingAndValidation({
            methodName: 'listGroupPhotos',
            input,
            schema: z.object({
                accommodationId: z.uuid(),
                groupId: z.uuid(),
                state: z.enum(['visible', 'archived']).optional()
            }),
            execute: ({ accommodationId, groupId, state = 'visible' }, actor) =>
                withTransaction(async (tx) => {
                    await readUnitListing({ accommodationId, actor, tx });
                    const groups = await accommodationUnitGroupModel.findByAccommodation({
                        accommodationId,
                        tx
                    });
                    if (!groups.some(({ id }) => id === groupId))
                        throw entityNotFoundError({ entityName: UNIT_GROUP_ENTITY_NAME });
                    const { items } = await accommodationMediaModel.findByAccommodation({
                        accommodationId,
                        owner: { unitGroupId: groupId },
                        state,
                        pageSize: MAX_PHOTOS_READ,
                        tx
                    });
                    return items.map((photo) => ({ ...photo, unitGroupId: groupId }));
                })
        });
    }
}
