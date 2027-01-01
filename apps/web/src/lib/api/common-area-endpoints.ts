/**
 * Protected endpoints of the common areas of a complex or hotel (HOS-55), for the editor of their
 * owner, with the two photo writes that put a photo of the general gallery in an area.
 *
 * @module lib/api/common-area-endpoints
 */
import type {
    CommonAreaInput,
    CommonAreaPatch,
    OwnerCommonArea,
    OwnerCommonAreas
} from '@repo/schemas';
import { apiClient } from './client';
import type { AccommodationMediaRow } from './endpoints-protected';
import type { ApiResult } from './types';

/** The address of one listing in the protected API. */
function listingPath({ accommodationId }: { readonly accommodationId: string }): string {
    return `/api/v1/protected/accommodations/${encodeURIComponent(accommodationId)}`;
}

/** The address of one area. */
function areaPath({
    accommodationId,
    areaId
}: {
    readonly accommodationId: string;
    readonly areaId: string;
}): string {
    return `${listingPath({ accommodationId })}/common-areas/${encodeURIComponent(areaId)}`;
}

/** Reads and changes the common areas of an owned complex or hotel. */
export const commonAreasApi = {
    /**
     * `GET /common-areas`: the areas in order, each with the ids of its visible photos.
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
    }): Promise<ApiResult<OwnerCommonAreas>> {
        return apiClient.getProtected({
            path: `${listingPath({ accommodationId })}/common-areas`,
            cookieHeader
        });
    },

    /** `POST /common-areas`: a new area, last in the order. */
    create({
        accommodationId,
        data
    }: {
        readonly accommodationId: string;
        readonly data: CommonAreaInput;
    }): Promise<ApiResult<OwnerCommonArea>> {
        return apiClient.post({
            path: `${listingPath({ accommodationId })}/common-areas`,
            body: data
        });
    },

    /** `PATCH /common-areas/:areaId`: only what changes; `null` clears a text. */
    patch({
        accommodationId,
        areaId,
        changes
    }: {
        readonly accommodationId: string;
        readonly areaId: string;
        readonly changes: CommonAreaPatch;
    }): Promise<ApiResult<OwnerCommonArea>> {
        return apiClient.patch({ path: areaPath({ accommodationId, areaId }), body: changes });
    },

    /** `DELETE /common-areas/:areaId`: its photos stay in the general gallery. */
    remove({
        accommodationId,
        areaId
    }: {
        readonly accommodationId: string;
        readonly areaId: string;
    }): Promise<ApiResult<{ readonly success: boolean }>> {
        return apiClient.delete({ path: areaPath({ accommodationId, areaId }) });
    },

    /** Adds an uploaded photo to the general gallery, in an area when one is given. */
    addPhoto({
        accommodationId,
        url,
        publicId,
        areaId
    }: {
        readonly accommodationId: string;
        readonly url: string;
        readonly publicId?: string;
        readonly areaId?: string;
    }): Promise<ApiResult<{ readonly media: AccommodationMediaRow }>> {
        return apiClient.postProtected({
            path: `${listingPath({ accommodationId })}/media`,
            body: {
                url,
                ...(publicId === undefined ? {} : { publicId }),
                ...(areaId === undefined ? {} : { commonAreaId: areaId })
            }
        });
    },

    /** Puts a photo of the general gallery in an area, or takes it off with `null`. */
    setPhotoArea({
        accommodationId,
        mediaId,
        areaId
    }: {
        readonly accommodationId: string;
        readonly mediaId: string;
        readonly areaId: string | null;
    }): Promise<ApiResult<{ readonly media: AccommodationMediaRow }>> {
        return apiClient.patch({
            path: `${listingPath({ accommodationId })}/media/${encodeURIComponent(mediaId)}`,
            body: { commonAreaId: areaId }
        });
    }
};
