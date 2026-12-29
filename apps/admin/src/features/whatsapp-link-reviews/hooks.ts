/**
 * @file hooks.ts
 * TanStack Query hooks and helpers of the WhatsApp link review queue (HOS-2939):
 * the admin list of "this number is already linked" requests, one request's
 * detail, and the revoke / reject resolutions.
 *
 * @module whatsapp-link-reviews/hooks
 */

import type {
    WhatsAppLinkReviewDetail,
    WhatsAppLinkReviewListResponse,
    WhatsAppLinkReviewResolveResult,
    WhatsAppLinkReviewStatus
} from '@repo/schemas';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchApi } from '@/lib/api/client';
import { isApiError } from '@/lib/errors';

/** Query-key root of the review list. */
export const WHATSAPP_LINK_REVIEWS_QUERY_KEY = ['whatsapp-link-reviews'] as const;

/** Query-key root of one review's detail. */
export const WHATSAPP_LINK_REVIEW_DETAIL_QUERY_KEY = ['whatsapp-link-review'] as const;

/** Error code the API answers with (HTTP 409) when the request is no longer pending. */
export const LINK_REVIEW_NOT_PENDING_CODE = 'LINK_REVIEW_NOT_PENDING';

/** The two ways an admin resolves a pending request. */
export type WhatsAppLinkReviewResolution = 'revoke' | 'reject';

const BASE_PATH = '/api/v1/admin/whatsapp-assistant/link-reviews';

/**
 * Builds the admin path of the list, of one review, or of one of its resolutions.
 *
 * @param input.id - Review id, for the detail or a resolution.
 * @param input.resolution - `revoke` or `reject`, together with `id`.
 * @returns The `/api/v1/admin/whatsapp-assistant/link-reviews...` path.
 */
export function buildWhatsAppLinkReviewPath({
    id,
    resolution
}: {
    readonly id?: string;
    readonly resolution?: WhatsAppLinkReviewResolution;
} = {}): string {
    if (!id) return BASE_PATH;
    return resolution ? `${BASE_PATH}/${id}/${resolution}` : `${BASE_PATH}/${id}`;
}

/** What the admin UI needs from a refused link-review call. */
export interface WhatsAppLinkReviewErrorInfo {
    readonly status: number | undefined;
    /** Machine code of the API envelope (`error.code`), when present. */
    readonly code: string | undefined;
}

/**
 * Reads the status and machine code of a refused call. `fetchApi` keeps the raw
 * body on the error, where the envelope is `{ error: { code } }`.
 *
 * @param error - Whatever a query or mutation threw.
 * @returns The status and `code`, each possibly absent.
 */
export function readWhatsAppLinkReviewError(error: unknown): WhatsAppLinkReviewErrorInfo {
    if (!isApiError(error)) return { status: undefined, code: undefined };
    const envelope = (error.body as { error?: Record<string, unknown> } | undefined)?.error;
    const code = envelope?.code;
    return { status: error.status, code: typeof code === 'string' ? code : undefined };
}

/**
 * Reads one page of the review queue for a status.
 *
 * @returns A TanStack Query result.
 */
export function useWhatsAppLinkReviewsQuery({
    status,
    page,
    pageSize
}: {
    readonly status: WhatsAppLinkReviewStatus;
    readonly page: number;
    readonly pageSize: number;
}) {
    return useQuery({
        queryKey: [...WHATSAPP_LINK_REVIEWS_QUERY_KEY, status, page, pageSize],
        queryFn: async () => {
            const response = await fetchApi<{ data: WhatsAppLinkReviewListResponse }>({
                path: `${buildWhatsAppLinkReviewPath()}?status=${status}&page=${page}&pageSize=${pageSize}`
            });
            return response.data.data;
        }
    });
}

/**
 * Reads one review's detail (the account holding the number, the requester, the
 * resolution). Skipped while no review is selected.
 *
 * @param input.id - Selected review id, or null.
 * @returns A TanStack Query result.
 */
export function useWhatsAppLinkReviewQuery({ id }: { readonly id: string | null }) {
    return useQuery({
        queryKey: [...WHATSAPP_LINK_REVIEW_DETAIL_QUERY_KEY, id],
        enabled: id !== null,
        queryFn: async () => {
            const response = await fetchApi<{ data: WhatsAppLinkReviewDetail }>({
                path: buildWhatsAppLinkReviewPath({ id: id ?? undefined })
            });
            return response.data.data;
        }
    });
}

/**
 * Revokes the old link or rejects the request. The list and the detail are
 * refetched on success AND on a 409 (already resolved or superseded, so what is
 * on screen is out of date).
 *
 * @returns A mutation taking `{ id, resolution, reason }`.
 */
export function useResolveWhatsAppLinkReviewMutation() {
    const queryClient = useQueryClient();
    const refresh = () =>
        Promise.all([
            queryClient.invalidateQueries({ queryKey: WHATSAPP_LINK_REVIEWS_QUERY_KEY }),
            queryClient.invalidateQueries({ queryKey: WHATSAPP_LINK_REVIEW_DETAIL_QUERY_KEY })
        ]);
    return useMutation({
        meta: { errorNotice: 'silent' },
        mutationFn: async (input: {
            readonly id: string;
            readonly resolution: WhatsAppLinkReviewResolution;
            readonly reason: string;
        }) => {
            const response = await fetchApi<{ data: WhatsAppLinkReviewResolveResult }>({
                path: buildWhatsAppLinkReviewPath(input),
                method: 'POST',
                body: { reason: input.reason }
            });
            return response.data.data;
        },
        onSuccess: refresh,
        onError: (error) => {
            if (readWhatsAppLinkReviewError(error).status === 409) refresh();
        }
    });
}
