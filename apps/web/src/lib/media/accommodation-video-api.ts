/**
 * @file accommodation-video-api.ts
 * @description Browser client of the own-MP4 upload of an accommodation (HOS-2033).
 *
 * Upload goes through XHR to expose transfer progress; status and delete use fetch.
 * Every function resolves to a discriminated result and never throws: a refusal carries
 * the server's typed `reason` so the editor can show the right message.
 */

import type { AccommodationVideoAssetOwner } from '@repo/schemas';
import { getApiUrl } from '@/lib/env';

/** Result of any call of this client. */
export type AccommodationVideoApiResult<T> =
    | { readonly ok: true; readonly data: T }
    | {
          readonly ok: false;
          readonly status: number;
          /** Typed refusal reason, or `NETWORK` / `TIMEOUT` / `UNKNOWN` for transport failures. */
          readonly reason: string;
      };

/** Upload timeout: a 50 MiB file on a slow mobile uplink plus the server's verification. */
const UPLOAD_TIMEOUT_MS = 5 * 60_000;

const base = (accommodationId: string): string =>
    `${getApiUrl()}/api/v1/protected/accommodations/${accommodationId}/videos/uploads`;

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
 * @param input.accommodationId - Target listing.
 * @param input.onProgress - Called with 0-100 while bytes are sent.
 * @returns The stored video, or a typed refusal.
 */
export function uploadAccommodationVideo(input: {
    readonly file: File;
    readonly accommodationId: string;
    readonly onProgress?: (percent: number) => void;
}): Promise<AccommodationVideoApiResult<AccommodationVideoAssetOwner | null>> {
    const formData = new FormData();
    formData.append('file', input.file);
    return new Promise((resolve) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', base(input.accommodationId));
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
                const video = (body as { data?: { video?: AccommodationVideoAssetOwner | null } })
                    ?.data?.video;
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
 * @param input.accommodationId - The listing.
 */
export async function getAccommodationVideo(input: {
    readonly accommodationId: string;
}): Promise<AccommodationVideoApiResult<AccommodationVideoAssetOwner | null>> {
    try {
        const response = await fetch(base(input.accommodationId), { credentials: 'include' });
        const body: unknown = await response.json().catch(() => null);
        if (!response.ok) {
            return { ok: false, status: response.status, reason: readReason(body) };
        }
        const video = (body as { data?: { video?: AccommodationVideoAssetOwner | null } })?.data
            ?.video;
        return { ok: true, data: video ?? null };
    } catch {
        return { ok: false, status: 0, reason: 'NETWORK' };
    }
}

/**
 * Deletes the live video of a listing.
 *
 * @param input.accommodationId - The listing.
 * @param input.assetId - The video id.
 */
export async function deleteAccommodationVideo(input: {
    readonly accommodationId: string;
    readonly assetId: string;
}): Promise<AccommodationVideoApiResult<true>> {
    try {
        const response = await fetch(`${base(input.accommodationId)}/${input.assetId}`, {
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
