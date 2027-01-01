/**
 * useAccommodationMedia — TanStack Query hooks for granular gallery CRUD on
 * the relational `accommodation_media` table (SPEC-204).
 *
 * Exposes:
 *  - useAccommodationMediaList(accommodationId)        → list query (GET)
 *  - useAccommodationMediaAdd(accommodationId)         → add mutation (POST)
 *  - useAccommodationMediaRemove(accommodationId)      → remove mutation (DELETE)
 *  - useAccommodationMediaSetFeatured(accommodationId) → set-featured mutation (PUT)
 *
 * All mutations invalidate BOTH the list query and the cached entity on success
 * via the shared query key factories (HOS-389 §3). Reorder is intentionally omitted — admin decided no drag/reorder
 * in the admin gallery UI (SPEC-204 locked decision).
 *
 * Response envelope shape (mirrors the FAQ endpoints):
 *   GET  → { success: true, data: { media: AccommodationMedia[] } }
 *   POST → { success: true, data: { media: AccommodationMedia } }
 *   PUT  → { success: true, data: { media: AccommodationMedia } }
 */

import type { AccommodationMedia, AccommodationMediaAddPayload } from '@repo/schemas';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchApi } from '@/lib/api/client';
import { invalidateAccommodationDetail } from './accommodationQueryKeys';

// ---------------------------------------------------------------------------
// Query key factory
// ---------------------------------------------------------------------------

/**
 * Centralised query key factory for accommodation media queries.
 * Using a factory keeps all invalidations consistent and avoids typo-driven
 * stale-data bugs.
 */
export const accommodationMediaQueryKeys = {
    all: (accommodationId: string) => ['accommodationMedia', accommodationId] as const,
    list: (accommodationId: string) =>
        [...accommodationMediaQueryKeys.all(accommodationId), 'list'] as const
};

// ---------------------------------------------------------------------------
// Endpoint helper
// ---------------------------------------------------------------------------

const mediaEndpoint = (accommodationId: string) =>
    `/api/v1/admin/accommodations/${accommodationId}/media`;

/**
 * Invalidates everything a gallery mutation just made stale (HOS-389 §3).
 *
 * The media list is the obvious half. The other half is the cached ENTITY: its
 * server-composed `media` object feeds the edit page's quality score, so
 * invalidating only the list left the page reporting "no cover" right after one
 * was uploaded, until some unrelated refetch happened to refresh it.
 *
 * Written once and shared by all three mutations rather than pasted into each
 * `onSuccess`: three copies is how one of them silently keeps the stale-entity
 * bug after the others are fixed.
 */
function invalidateAfterMediaMutation(
    queryClient: ReturnType<typeof useQueryClient>,
    accommodationId: string
): void {
    queryClient.invalidateQueries({
        queryKey: accommodationMediaQueryKeys.list(accommodationId)
    });
    queryClient.invalidateQueries({
        queryKey: invalidateAccommodationDetail(accommodationId)
    });
}

// ---------------------------------------------------------------------------
// List query
// ---------------------------------------------------------------------------

/**
 * Fetches the list of visible media rows for a given accommodation.
 *
 * The endpoint defaults to `state=visible` when no filter is supplied, which
 * is what the GalleryManager always uses (archive management is out of scope
 * for the admin panel's gallery tab).
 *
 * @param accommodationId - UUID of the accommodation.
 */
export function useAccommodationMediaList(accommodationId: string) {
    return useQuery({
        queryKey: accommodationMediaQueryKeys.list(accommodationId),
        queryFn: async () => {
            const response = await fetchApi<unknown>({
                path: `${mediaEndpoint(accommodationId)}?state=visible`
            });
            // API returns { success: true, data: { media: AccommodationMedia[] } }
            const body = response.data as { data?: { media?: AccommodationMedia[] } };
            return body.data?.media ?? [];
        },
        enabled: Boolean(accommodationId),
        staleTime: 2 * 60 * 1000
    });
}

// ---------------------------------------------------------------------------
// Add mutation
// ---------------------------------------------------------------------------

/**
 * Mutation to add a new photo to the accommodation gallery.
 *
 * The caller must first upload the file via `uploadEntityImage.mutateAsync`
 * (from `useMediaUpload`) to get the `{ url, publicId }` pair, then pass
 * both to this mutation as part of the `AccommodationMediaAddPayload`.
 *
 * On success the list query is invalidated so the UI refetches the updated
 * gallery from the server.
 *
 * @param accommodationId - UUID of the accommodation.
 */
export function useAccommodationMediaAdd(accommodationId: string) {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async (payload: AccommodationMediaAddPayload) => {
            const response = await fetchApi<unknown>({
                path: mediaEndpoint(accommodationId),
                method: 'POST',
                body: payload
            });
            const body = response.data as { data?: { media?: AccommodationMedia } };
            const media = body.data?.media;
            if (!media) {
                throw new Error(
                    'addMedia response did not include the expected data.media payload'
                );
            }
            return media;
        },
        meta: { errorNotice: 'silent' },
        onSuccess: () => {
            invalidateAfterMediaMutation(queryClient, accommodationId);
        }
    });
}

// ---------------------------------------------------------------------------
// Add-featured mutation (HOS-803)
// ---------------------------------------------------------------------------

/**
 * Mutation to register an uploaded photo as the accommodation's COVER, in one
 * request.
 *
 * Replaces the `add` + `setFeatured` pair the portada uploader used to run. That
 * pair was refused at its first step whenever the gallery sat at the plan cap —
 * the photo limit counts the gallery alone, because a cover is not a gallery
 * item — so an owner at the cap could never change their cover. This endpoint
 * creates the row already featured and DELETES the photo it replaces in the
 * same transaction, so there is no intermediate gallery row left to be capped.
 *
 * The replaced photo is NOT kept: it does not fall back into the gallery, it
 * disappears from the listing. The delete is soft (`deletedAt`) and its stored
 * file is left in place, so the row is recoverable, but nothing in the product
 * surfaces it — do not present the old cover as still available.
 *
 * The response reports that photo's id, which is the only handle a caller has on
 * the row that just went. This hook invalidates and refetches rather than using
 * it, but it is returned so an optimistic caller can drop that row.
 *
 * @param accommodationId - UUID of the accommodation.
 */
export function useAccommodationMediaAddFeatured(accommodationId: string) {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async (payload: AccommodationMediaAddPayload) => {
            const response = await fetchApi<unknown>({
                path: `${mediaEndpoint(accommodationId)}/featured`,
                method: 'POST',
                body: payload
            });
            const body = response.data as {
                data?: {
                    media?: AccommodationMedia;
                    previousFeatured?: { readonly id: string } | null;
                };
            };
            const media = body.data?.media;
            if (!media) {
                throw new Error(
                    'addFeaturedMedia response did not include the expected data.media payload'
                );
            }
            return { media, previousFeatured: body.data?.previousFeatured ?? null };
        },
        meta: { errorNotice: 'silent' },
        onSuccess: () => {
            invalidateAfterMediaMutation(queryClient, accommodationId);
        }
    });
}

// ---------------------------------------------------------------------------
// Remove mutation
// ---------------------------------------------------------------------------

/**
 * Mutation to remove (soft-delete) a single media row from the gallery.
 *
 * After removal the remaining visible rows are resequenced server-side.
 * On success the list query is invalidated.
 *
 * @param accommodationId - UUID of the accommodation.
 */
export function useAccommodationMediaRemove(accommodationId: string) {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async ({ mediaId }: { readonly mediaId: string }) => {
            await fetchApi({
                path: `${mediaEndpoint(accommodationId)}/${mediaId}`,
                method: 'DELETE'
            });
            return mediaId;
        },
        meta: { errorNotice: 'silent' },
        onSuccess: () => {
            invalidateAfterMediaMutation(queryClient, accommodationId);
        }
    });
}

// ---------------------------------------------------------------------------
// Set-featured mutation
// ---------------------------------------------------------------------------

/**
 * Mutation to promote a gallery photo to the featured (portada) slot.
 *
 * The backend's single-featured invariant automatically unmarks the
 * previous featured row in the same transaction. After this mutation
 * succeeds the list query is invalidated so the UI sees the updated
 * `isFeatured` flags without any manual state juggling.
 *
 * @param accommodationId - UUID of the accommodation.
 */
export function useAccommodationMediaSetFeatured(accommodationId: string) {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async ({ mediaId }: { readonly mediaId: string }) => {
            const response = await fetchApi<unknown>({
                path: `${mediaEndpoint(accommodationId)}/${mediaId}/featured`,
                method: 'PUT'
            });
            const body = response.data as { data?: { media?: AccommodationMedia } };
            const media = body.data?.media;
            if (!media) {
                throw new Error(
                    'setFeatured response did not include the expected data.media payload'
                );
            }
            return media;
        },
        meta: { errorNotice: 'silent' },
        onSuccess: () => {
            invalidateAfterMediaMutation(queryClient, accommodationId);
        }
    });
}

// ---------------------------------------------------------------------------
// Update-text mutation (HOS-388)
// ---------------------------------------------------------------------------

/** The text fields a staff member may correct on an existing photo. */
export interface AccommodationMediaTextPatch {
    readonly caption?: string | null;
    readonly description?: string | null;
    readonly alt?: string | null;
}

/**
 * Mutation to correct a photo's text metadata (HOS-388).
 *
 * Only `caption`, `description` and `alt` travel from this UI. `attribution`
 * is accepted by the endpoint but is a composed stock-image credit object, not
 * something a moderator types over someone else's photo — the host-facing
 * editor owns it.
 *
 * Each field is nullable and OMITTED keys are left untouched by the server, so
 * the caller must send `null` — not `''` — to clear one. Sending `''` would
 * store an empty string, which reads as "this photo has an alt" to every
 * consumer while announcing nothing to a screen reader.
 *
 * @param accommodationId - UUID of the accommodation.
 */
export function useAccommodationMediaUpdateText(accommodationId: string) {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async ({
            mediaId,
            patch
        }: {
            readonly mediaId: string;
            readonly patch: AccommodationMediaTextPatch;
        }) => {
            const response = await fetchApi<unknown>({
                path: `${mediaEndpoint(accommodationId)}/${mediaId}`,
                method: 'PATCH',
                body: patch
            });
            const body = response.data as { data?: { media?: AccommodationMedia } };
            const media = body.data?.media;
            if (!media) {
                throw new Error(
                    'updateText response did not include the expected data.media payload'
                );
            }
            return media;
        },
        meta: { errorNotice: 'silent' },
        onSuccess: () => {
            invalidateAfterMediaMutation(queryClient, accommodationId);
        }
    });
}
