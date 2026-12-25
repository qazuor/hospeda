/**
 * @file endpoints-listing-preview.ts
 * @description API calls of the listing preview link (HOS-354).
 */

import type {
    ListingPreviewLinkIssue,
    ListingPreviewLinkRevoke,
    ListingPreviewLinkStatus,
    ListingPreviewView
} from '@repo/schemas';
import { apiClient } from './client';
import type { ApiResult } from './types';

/** Reads an unpublished listing with its token. The token travels in the body, never in a URL. */
export const listingPreviewApi = {
    view({ token }: { readonly token: string }): Promise<ApiResult<ListingPreviewView>> {
        return apiClient.post({ path: '/api/v1/public/listing-preview/view', body: { token } });
    }
};

/** Path segment of each vertical in the protected tier. */
const RESOURCE = {
    accommodation: 'accommodations',
    venue: 'venues',
    experience: 'experiences'
} as const;

interface ListingRef {
    readonly vertical: keyof typeof RESOURCE;
    readonly id: string;
}

const linkPath = ({ vertical, id }: ListingRef): string =>
    `/api/v1/protected/${RESOURCE[vertical]}/${encodeURIComponent(id)}/preview-link`;

/** Owner side: status, issue (the token is returned once) and revoke. */
export const listingPreviewLinkApi = {
    status(ref: ListingRef): Promise<ApiResult<ListingPreviewLinkStatus>> {
        return apiClient.getProtected({ path: linkPath(ref) });
    },
    issue(ref: ListingRef): Promise<ApiResult<ListingPreviewLinkIssue>> {
        return apiClient.postProtected({ path: linkPath(ref) });
    },
    revoke(ref: ListingRef): Promise<ApiResult<ListingPreviewLinkRevoke>> {
        return apiClient.delete({ path: linkPath(ref) });
    }
};
