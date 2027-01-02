/**
 * Protected endpoints of the units of a complex or hotel (HOS-55), for the editor of their owner.
 * Kept beside the other split `endpoints-*.ts` files instead of inside the oversized
 * `endpoints-protected.ts`.
 *
 * @module lib/api/unit-endpoints
 */
import type {
    AccommodationFamilyHttpBody,
    OwnerAccommodationFamily,
    OwnerUnit,
    OwnerUnitGroup,
    OwnerUnitGroupPhoto,
    OwnerUnitGroupPhotos,
    OwnerUnitGroupWithUnits,
    OwnerUnits,
    OwnerUnitVisibility,
    UnitCalendarSyncStatusListResponse,
    UnitGroupCreateHttpBody,
    UnitGroupPatchHttpBody,
    UnitNoun
} from '@repo/schemas';
import { apiClient } from './client';
import type { ApiResult } from './types';

/** Publishing recounts the plan of the owner under a lock, so it gets more than the default 10s. */
const VISIBILITY_TIMEOUT_MS = 30_000;

/** The address of one listing in the protected API. */
function listingPath({ accommodationId }: { readonly accommodationId: string }): string {
    return `/api/v1/protected/accommodations/${encodeURIComponent(accommodationId)}`;
}

/** The address of one unit. */
function unitPath({
    accommodationId,
    unitId
}: {
    readonly accommodationId: string;
    readonly unitId: string;
}): string {
    return `${listingPath({ accommodationId })}/units/${encodeURIComponent(unitId)}`;
}

/** The address of the photos of one group. */
function photosPath({
    accommodationId,
    groupId
}: {
    readonly accommodationId: string;
    readonly groupId: string;
}): string {
    return `${listingPath({ accommodationId })}/unit-groups/${encodeURIComponent(groupId)}/media`;
}

/** Reads and changes the units of an owned complex or hotel. */
export const unitsApi = {
    /**
     * `PUT /family`: turns a listing that was never published into a common one, a complex or a
     * hotel. Asking for what it already is writes nothing, so a lost answer can be asked again.
     *
     * @param input.accommodationId - The listing
     * @param input.change - What it becomes
     */
    changeFamily({
        accommodationId,
        change
    }: {
        readonly accommodationId: string;
        readonly change: AccommodationFamilyHttpBody;
    }): Promise<ApiResult<OwnerAccommodationFamily>> {
        return apiClient.put({
            path: `${listingPath({ accommodationId })}/family`,
            body: change
        });
    },

    /**
     * `GET /units`: the groups in order, with their units, cover and what each one still needs, and
     * how much of the plan is used.
     *
     * @param input.accommodationId - The complex or hotel
     * @param input.cookieHeader - The session, when a page asks from the server
     */
    list({
        accommodationId,
        cookieHeader
    }: {
        readonly accommodationId: string;
        readonly cookieHeader?: string;
    }): Promise<ApiResult<OwnerUnits>> {
        return apiClient.getProtected({
            path: `${listingPath({ accommodationId })}/units`,
            cookieHeader
        });
    },

    /**
     * `PUT /unit-noun`: changes the word the listing uses for its units.
     *
     * @param input.accommodationId - The complex or hotel
     * @param input.unitNoun - The new word
     */
    setNoun({
        accommodationId,
        unitNoun
    }: {
        readonly accommodationId: string;
        readonly unitNoun: UnitNoun;
    }): Promise<ApiResult<{ readonly unitNoun: UnitNoun }>> {
        return apiClient.put({
            path: `${listingPath({ accommodationId })}/unit-noun`,
            body: { unitNoun }
        });
    },

    /**
     * `POST /unit-groups`: creates a group with its units, all in draft.
     *
     * @param input.accommodationId - The complex or hotel
     * @param input.group - The group, its price in pesos, and how many units it has
     * @returns The group and its units. After a 5xx or a network failure it may have been created:
     *   read the list again
     */
    createGroup({
        accommodationId,
        group
    }: {
        readonly accommodationId: string;
        readonly group: UnitGroupCreateHttpBody;
    }): Promise<ApiResult<OwnerUnitGroupWithUnits>> {
        return apiClient.postProtected({
            path: `${listingPath({ accommodationId })}/unit-groups`,
            body: group
        });
    },

    /**
     * `PATCH /unit-groups/:groupId`: edits a group over the version its owner was looking at.
     *
     * @param input.accommodationId - The complex or hotel
     * @param input.groupId - The group
     * @param input.changes - Only what changes (`null` clears it) and the `version` it was read with
     */
    updateGroup({
        accommodationId,
        groupId,
        changes
    }: {
        readonly accommodationId: string;
        readonly groupId: string;
        readonly changes: UnitGroupPatchHttpBody;
    }): Promise<ApiResult<OwnerUnitGroup>> {
        return apiClient.patch({
            path: `${listingPath({ accommodationId })}/unit-groups/${encodeURIComponent(groupId)}`,
            body: changes
        });
    },

    /**
     * `PUT /unit-groups/order`: saves the order of the groups.
     *
     * @param input.accommodationId - The complex or hotel
     * @param input.groupIds - Every live group, once, in the new order
     */
    reorderGroups({
        accommodationId,
        groupIds
    }: {
        readonly accommodationId: string;
        readonly groupIds: readonly string[];
    }): Promise<ApiResult<{ readonly groupIds: readonly string[] }>> {
        return apiClient.put({
            path: `${listingPath({ accommodationId })}/unit-groups/order`,
            body: { groupIds }
        });
    },

    /**
     * `GET /unit-groups/:groupId/media`: the photos of a group in order, in any moderation state,
     * and the maximum of the plan per group.
     *
     * @param input.accommodationId - The complex or hotel
     * @param input.groupId - The group
     */
    listPhotos({
        accommodationId,
        groupId
    }: {
        readonly accommodationId: string;
        readonly groupId: string;
    }): Promise<ApiResult<OwnerUnitGroupPhotos>> {
        return apiClient.getProtected({ path: photosPath({ accommodationId, groupId }) });
    },

    /**
     * `POST /unit-groups/:groupId/media`: adds an image that is already uploaded, at the end.
     *
     * @param input.accommodationId - The complex or hotel
     * @param input.groupId - The group
     * @param input.photo - The address of the image
     */
    addPhoto({
        accommodationId,
        groupId,
        photo
    }: {
        readonly accommodationId: string;
        readonly groupId: string;
        readonly photo: { readonly url: string; readonly publicId?: string };
    }): Promise<ApiResult<OwnerUnitGroupPhoto>> {
        return apiClient.postProtected({
            path: photosPath({ accommodationId, groupId }),
            body: photo
        });
    },

    /**
     * `PUT /unit-groups/:groupId/media/order`: saves the order of the photos of a group.
     *
     * @param input.accommodationId - The complex or hotel
     * @param input.groupId - The group
     * @param input.mediaIds - Every visible photo, once, in the new order
     */
    reorderPhotos({
        accommodationId,
        groupId,
        mediaIds
    }: {
        readonly accommodationId: string;
        readonly groupId: string;
        readonly mediaIds: readonly string[];
    }): Promise<ApiResult<{ readonly mediaIds: readonly string[] }>> {
        return apiClient.put({
            path: `${photosPath({ accommodationId, groupId })}/order`,
            body: { mediaIds }
        });
    },

    /**
     * `POST /units/visibility`: publishes and hides units, all or nothing.
     *
     * @param input.accommodationId - The complex or hotel
     * @param input.publish - Ids to publish
     * @param input.hide - Ids to send back to draft
     * @returns The groups and the usage as they were left. After a 5xx or a network failure the
     *   change may have been made: read the list again
     */
    setVisibility({
        accommodationId,
        publish = [],
        hide = []
    }: {
        readonly accommodationId: string;
        readonly publish?: readonly string[];
        readonly hide?: readonly string[];
    }): Promise<ApiResult<OwnerUnitVisibility>> {
        return apiClient.postProtected({
            path: `${listingPath({ accommodationId })}/units/visibility`,
            body: { publish, hide },
            timeoutMs: VISIBILITY_TIMEOUT_MS
        });
    },

    /**
     * `PATCH /units/:unitId`: renames a unit, or puts it in repair or back in service.
     *
     * @param input.accommodationId - The complex or hotel
     * @param input.unitId - The unit
     * @param input.changes - Only what changes
     */
    updateUnit({
        accommodationId,
        unitId,
        changes
    }: {
        readonly accommodationId: string;
        readonly unitId: string;
        readonly changes: { readonly name?: string; readonly outOfService?: boolean };
    }): Promise<ApiResult<OwnerUnit>> {
        return apiClient.patch({ path: unitPath({ accommodationId, unitId }), body: changes });
    },

    /**
     * `POST /unit-groups/:groupId/units`: adds units equal to the ones of a group, as drafts.
     * It has no idempotency key: sent twice it adds twice, so never send it again without reading
     * the list first.
     *
     * @param input.accommodationId - The complex or hotel
     * @param input.groupId - The group
     * @param input.count - How many to add
     * @returns Only the new units
     */
    addUnits({
        accommodationId,
        groupId,
        count
    }: {
        readonly accommodationId: string;
        readonly groupId: string;
        readonly count: number;
    }): Promise<ApiResult<{ readonly units: readonly OwnerUnit[] }>> {
        return apiClient.postProtected({
            path: `${listingPath({ accommodationId })}/unit-groups/${encodeURIComponent(groupId)}/units`,
            body: { count }
        });
    },

    /**
     * `DELETE /units/:unitId`: deletes a unit, and its group with it when it is the last one.
     *
     * @param input.accommodationId - The complex or hotel
     * @param input.unitId - The unit
     * @param input.occupancyToken - Proof of the taken dates the owner has just seen
     * @param input.keepGroup - The owner was not told that the group goes too: then the last one is
     *   refused with `LAST_UNIT_OF_GROUP` and nothing is deleted
     */
    deleteUnit({
        accommodationId,
        unitId,
        occupancyToken,
        keepGroup
    }: {
        readonly accommodationId: string;
        readonly unitId: string;
        readonly occupancyToken?: string;
        readonly keepGroup?: boolean;
    }): Promise<ApiResult<{ readonly deleted: true }>> {
        const query = new URLSearchParams({
            ...(keepGroup ? { keepGroup: 'true' } : {}),
            ...(occupancyToken ? { occupancyToken } : {})
        }).toString();
        const path = unitPath({ accommodationId, unitId });
        return apiClient.delete({ path: query ? `${path}?${query}` : path });
    },

    /**
     * `GET /units/calendar-sync/status`: the calendars each unit has, or had, connected.
     *
     * @param input.accommodationId - The complex or hotel
     */
    listCalendars({
        accommodationId
    }: {
        readonly accommodationId: string;
    }): Promise<ApiResult<UnitCalendarSyncStatusListResponse>> {
        return apiClient.getProtected({
            path: `${listingPath({ accommodationId })}/units/calendar-sync/status`
        });
    }
};
