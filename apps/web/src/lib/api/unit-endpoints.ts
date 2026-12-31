/**
 * Protected endpoints of the units of a complex or hotel (HOS-55), for the editor of their owner.
 * Kept beside the other split `endpoints-*.ts` files instead of inside the oversized
 * `endpoints-protected.ts`.
 *
 * @module lib/api/unit-endpoints
 */
import type {
    OwnerUnitGroup,
    OwnerUnitGroupPhoto,
    OwnerUnitGroupPhotos,
    OwnerUnitGroupWithUnits,
    OwnerUnits,
    OwnerUnitVisibility,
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
    }
};
