/**
 * @file listing-video-api.ts
 * @description Browser client of the own-MP4 upload of a listing of any vertical
 * (accommodation HOS-2033, venue and experience HOS-3066). The three verticals share the
 * contract; only the collection segment of the path differs.
 *
 * Upload goes through XHR to expose transfer progress; status and delete use fetch.
 * Every function resolves to a discriminated result and never throws: a refusal carries
 * the server's typed `reason` so the editor can show the right message.
 */

import type { ListingVideoAssetOwner } from '@repo/schemas';
import { getApiUrl } from '@/lib/env';

/** The verticals whose listings can host an own MP4. */
export type ListingVideoVertical = 'accommodation' | 'venue' | 'experience';

/** Protected API collection of each vertical. */
const COLLECTION: Readonly<Record<ListingVideoVertical, string>> = {
    accommodation: 'accommodations',
    venue: 'venues',
    experience: 'experiences'
};

/** Result of any call of this client. */
export type ListingVideoApiResult<T> =
    | { readonly ok: true; readonly data: T }
    | {
          readonly ok: false;
          readonly status: number;
          /** Typed refusal reason, or `NETWORK` / `TIMEOUT` / `UNKNOWN` for transport failures. */
          readonly reason: string;
      };

/** What the owner status read answers. */
export interface ListingVideoStatus {
    readonly video: ListingVideoAssetOwner | null;
    /** Whether visitors currently get the video. */
    readonly publiclyVisible: boolean;
}

/** Upload timeout: a 50 MiB file on a slow mobile uplink plus the server's verification. */
const UPLOAD_TIMEOUT_MS = 5 * 60_000;

const base = (input: {
    readonly vertical: ListingVideoVertical;
    readonly listingId: string;
}): string =>
    `${getApiUrl()}/api/v1/protected/${COLLECTION[input.vertical]}/${input.listingId}/videos/uploads`;

/** Extracts `{ error: { reason } }` from a response body, when present. */
function readReason(body: unknown): string {
    const error = (body as { error?: { reason?: unknown; code?: unknown } } | null)?.error;
    if (typeof error?.reason === 'string') return error.reason;
    if (typeof error?.code === 'string') return error.code;
    return 'UNKNOWN';
}

/**
 * Uploads one MP4 with progress.
 *
 * @param input.file - The chosen file.
 * @param input.vertical - The listing's vertical.
 * @param input.listingId - Target listing.
 * @param input.onProgress - Called with 0-100 while bytes are sent.
 * @returns The stored video, or a typed refusal.
 */
export function uploadListingVideo(input: {
    readonly file: File;
    readonly vertical: ListingVideoVertical;
    readonly listingId: string;
    readonly onProgress?: (percent: number) => void;
}): Promise<ListingVideoApiResult<ListingVideoAssetOwner | null>> {
    const formData = new FormData();
    formData.append('file', input.file);
    return new Promise((resolve) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', base(input));
        xhr.withCredentials = true;
        xhr.timeout = UPLOAD_TIMEOUT_MS;
        xhr.upload.addEventListener('progress', (event) => {
            if (event.lengthComputable) {
                input.onProgress?.(Math.round((event.loaded / event.total) * 100));
            }
        });
        xhr.addEventListener('load', () => {
            let body: unknown = null;
            try {
                body = JSON.parse(xhr.responseText);
            } catch {
                body = null;
            }
            if (xhr.status >= 200 && xhr.status < 300) {
                const video = (body as { data?: { video?: ListingVideoAssetOwner | null } })?.data
                    ?.video;
                resolve({ ok: true, data: video ?? null });
                return;
            }
            resolve({ ok: false, status: xhr.status, reason: readReason(body) });
        });
        xhr.addEventListener('error', () => resolve({ ok: false, status: 0, reason: 'NETWORK' }));
        xhr.addEventListener('timeout', () => resolve({ ok: false, status: 0, reason: 'TIMEOUT' }));
        xhr.send(formData);
    });
}

/**
 * Reads the live video of a listing (owner view).
 *
 * @param input.vertical - The listing's vertical.
 * @param input.listingId - The listing.
 */
export async function getListingVideo(input: {
    readonly vertical: ListingVideoVertical;
    readonly listingId: string;
}): Promise<ListingVideoApiResult<ListingVideoStatus>> {
    try {
        const response = await fetch(base(input), { credentials: 'include' });
        const body: unknown = await response.json().catch(() => null);
        if (!response.ok) {
            return { ok: false, status: response.status, reason: readReason(body) };
        }
        const data = (body as { data?: Partial<ListingVideoStatus> })?.data;
        // Only an explicit `false` hides: an API that does not send the field yet says nothing.
        return {
            ok: true,
            data: {
                video: data?.video ?? null,
                publiclyVisible: data?.publiclyVisible !== false
            }
        };
    } catch {
        return { ok: false, status: 0, reason: 'NETWORK' };
    }
}

/**
 * Deletes the live video of a listing.
 *
 * @param input.vertical - The listing's vertical.
 * @param input.listingId - The listing.
 * @param input.assetId - The video id.
 */
export async function deleteListingVideo(input: {
    readonly vertical: ListingVideoVertical;
    readonly listingId: string;
    readonly assetId: string;
}): Promise<ListingVideoApiResult<true>> {
    try {
        const response = await fetch(`${base(input)}/${input.assetId}`, {
            method: 'DELETE',
            credentials: 'include'
        });
        if (!response.ok) {
            const body: unknown = await response.json().catch(() => null);
            return { ok: false, status: response.status, reason: readReason(body) };
        }
        return { ok: true, data: true };
    } catch {
        return { ok: false, status: 0, reason: 'NETWORK' };
    }
}
