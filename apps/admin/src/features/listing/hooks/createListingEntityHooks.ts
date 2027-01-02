/**
 * @file createListingEntityHooks.ts
 * Factory that extends the generic `createEntityHooks` CRUD suite with
 * listing-domain mutations:
 *
 *   - `useAssignOwnerMutation`    — POST  `${endpoint}/${id}/assign-owner`
 *   - `useModerateReviewMutation` — POST  `${endpoint}/reviews/${reviewId}/moderate`
 *   - `usePendingReviewsQuery`    — GET   `${endpoint}/reviews?status=PENDING&…`
 *
 * The factory delegates standard CRUD (list, detail, create, update, patch,
 * delete, restore) to `createEntityHooks` and adds only the
 * listing-specific hooks on top.
 *
 * Response unwrapping follows the verified venue/accommodation API shape:
 *   GET detail   →  `{ success, data: <entity> }`          → unwrap `response.data.data`
 *   GET list     →  `{ success, data: { items, pagination } }` → handled by createEntityHooks
 *   POST mutate  →  `{ success, data: <entity | null> }`   → unwrap `response.data.data`
 *
 * @module createListingEntityHooks
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { fetchApi } from '@/lib/api/client';
import { createEntityHooks } from '@/lib/factories/createEntityHooks';
import { createEntityQueryKeys } from '@/lib/query-keys/factory';

/** Only proves that the decision was answered: the lists read the review again. */
const moderatedReviewSchema = z.object({ id: z.string() });

// ---------------------------------------------------------------------------
// Input types
// ---------------------------------------------------------------------------

/**
 * Parameters required to instantiate the listing entity hooks factory.
 *
 * @typeParam TData - Entity shape; must have an `id: string` field.
 */
export type ListingEntityHooksConfig = {
    /**
     * Entity name used as the TanStack Query root cache key (e.g. `'venue'`).
     * Must match the `entityName` passed to `createListingListConfig`.
     */
    readonly entityName: string;

    /**
     * Base admin API endpoint (e.g. `'/api/v1/admin/venue'`).
     */
    readonly apiEndpoint: string;
};

// ---------------------------------------------------------------------------
// Mutation/query input shapes
// ---------------------------------------------------------------------------

/** Input for the verify mutation (HOS-3048). */
export type VerifyListingInput = {
    readonly id: string;
    readonly isVerified: boolean;
};

/** Input for the assign-owner mutation. */
export type AssignOwnerInput = {
    /** ID of the listing entity to update. */
    readonly id: string;
    /** ID of the user who will become the new owner. */
    readonly ownerId: string;
};

/** Decision values for review moderation. */
export type ReviewModerationDecision = 'APPROVED' | 'REJECTED';

/** Input for the moderate-review mutation. */
export type ModerateReviewInput = {
    /** ID of the review to moderate. */
    readonly reviewId: string;
    /** Moderation decision. */
    readonly decision: ReviewModerationDecision;
    /** Optional reason (required when decision is `'REJECTED'`). */
    readonly reason?: string;
};

/** Query params shared by review lists. */
export type PendingReviewsQueryParams = {
    /** Page number (1-based). */
    readonly page?: number;
    /** Items per page. */
    readonly pageSize?: number;
    /** Additional arbitrary filters forwarded to the API. */
    readonly filters?: Readonly<Record<string, string | number | boolean>>;
};

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

/**
 * Creates a full set of CRUD + listing-specific hooks for a listing entity.
 *
 * The returned object contains all hooks from `createEntityHooks` plus:
 *   - `useAssignOwnerMutation` — reassign the entity owner.
 *   - `useVerifyMutation` — verify or unverify the listing (HOS-3048).
 *   - `useModerateReviewMutation` — approve or reject a review.
 *   - `usePendingReviewsQuery` — query reviews awaiting moderation.
 *
 * @typeParam TData - Entity shape (must extend `{ id: string }`).
 * @param config - Entity name and API endpoint.
 * @returns Object containing all entity hooks.
 *
 * @example
 * ```ts
 * // In the venue feature (SPEC-240):
 * const venueHooks = createListingEntityHooks<VenueAdmin>({
 *   entityName: 'venue',
 *   apiEndpoint: '/api/v1/admin/venue',
 * });
 *
 * // In a component:
 * const assignOwner = venueHooks.useAssignOwnerMutation();
 * const moderateReview = venueHooks.useModerateReviewMutation();
 * const { data: pendingReviews } = venueHooks.usePendingReviewsQuery({ page: 1 });
 * ```
 */
export function createListingEntityHooks<TData extends { id: string }, TReview = unknown>(
    config: ListingEntityHooksConfig
) {
    const { entityName, apiEndpoint } = config;

    // ------------------------------------------------------------------
    // Standard CRUD hooks (list, detail, create, update, patch, delete, …)
    // ------------------------------------------------------------------
    const crudHooks = createEntityHooks<TData>({ entityName, apiEndpoint });
    const queryKeys = createEntityQueryKeys(entityName);

    // ------------------------------------------------------------------
    // Listing-specific: assign owner
    // ------------------------------------------------------------------

    /**
     * Mutation hook that reassigns the owner of a listing entity.
     *
     * Calls `POST ${apiEndpoint}/${id}/assign-owner` with `{ ownerId }`.
     * Invalidates the entity detail and list caches on success.
     *
     * @returns A TanStack Query `UseMutationResult`.
     */
    function useAssignOwnerMutation() {
        const queryClient = useQueryClient();

        return useMutation({
            mutationFn: async ({ id, ownerId }: AssignOwnerInput) => {
                const response = await fetchApi<{ data: TData }>({
                    path: `${apiEndpoint}/${id}/assign-owner`,
                    method: 'POST',
                    body: { ownerId }
                });

                // Response shape: { success, data: <entity> }
                return (response.data as { data?: TData }).data as TData;
            },
            onSuccess: (_data, variables) => {
                queryClient.invalidateQueries({ queryKey: queryKeys.detail(variables.id) });
                queryClient.invalidateQueries({ queryKey: queryKeys.lists() });
            }
        });
    }

    // ------------------------------------------------------------------
    // Listing-specific: verification badge (HOS-3048)
    // ------------------------------------------------------------------

    /**
     * Mutation hook that verifies or unverifies a listing entity.
     *
     * Calls `POST ${apiEndpoint}/${id}/verify` with `{ isVerified }`: the dedicated
     * endpoint, because `isVerified` is server-managed and never accepted by the
     * generic update. Invalidates the entity detail and list caches on success.
     *
     * @returns A TanStack Query `UseMutationResult`.
     */
    function useVerifyMutation() {
        const queryClient = useQueryClient();

        return useMutation({
            meta: { errorNotice: 'silent' },
            mutationFn: async ({ id, isVerified }: VerifyListingInput) => {
                const response = await fetchApi<{ data: TData }>({
                    path: `${apiEndpoint}/${id}/verify`,
                    method: 'POST',
                    body: { isVerified }
                });

                // Response shape: { success, data: <entity> }
                return (response.data as { data?: TData }).data as TData;
            },
            onSuccess: (_data, variables) => {
                queryClient.invalidateQueries({ queryKey: queryKeys.detail(variables.id) });
                queryClient.invalidateQueries({ queryKey: queryKeys.lists() });
            }
        });
    }

    // ------------------------------------------------------------------
    // Listing-specific: review moderation
    // ------------------------------------------------------------------

    /**
     * Mutation hook that approves or rejects a review for a listing entity.
     *
     * Calls `POST ${apiEndpoint}/reviews/${reviewId}/moderate`
     * with `{ decision, reason? }`.
     * Invalidates all review-related queries for this entity on success.
     *
     * @returns A TanStack Query `UseMutationResult`.
     */
    function useModerateReviewMutation() {
        const queryClient = useQueryClient();

        return useMutation({
            meta: { errorNotice: 'silent' },
            mutationFn: async ({ reviewId, decision, reason }: ModerateReviewInput) => {
                const body: Record<string, unknown> = { decision };
                if (reason !== undefined) {
                    body.reason = reason;
                }

                const response = await fetchApi({
                    path: `${apiEndpoint}/reviews/${reviewId}/moderate`,
                    method: 'POST',
                    body,
                    schema: moderatedReviewSchema
                });

                return response.data;
            },
            onSuccess: async () => {
                await Promise.all([
                    queryClient.invalidateQueries({ queryKey: [...queryKeys.all, 'reviews'] }),
                    queryClient.invalidateQueries({ queryKey: queryKeys.details() }),
                    queryClient.invalidateQueries({ queryKey: queryKeys.lists() })
                ]);
            }
        });
    }

    /**
     * Fetches reviews, optionally filtered by moderation state and listing ID.
     *
     * @param params - Optional pagination and filter params.
     * @returns A TanStack Query `UseQueryResult`.
     */
    function useReviewsQuery(params: PendingReviewsQueryParams = {}) {
        const { page = 1, pageSize = 20, filters = {} } = params;

        return useQuery({
            queryKey: [...queryKeys.all, 'reviews', { page, pageSize, filters }],
            queryFn: async () => {
                const searchParams = new URLSearchParams();
                searchParams.set('page', String(page));
                searchParams.set('pageSize', String(pageSize));

                for (const [key, value] of Object.entries(filters)) {
                    searchParams.set(key, String(value));
                }

                const response = await fetchApi<{
                    data: {
                        items: readonly TReview[];
                        pagination: { page: number; pageSize: number; total: number };
                    };
                }>({ path: `${apiEndpoint}/reviews?${searchParams.toString()}` });

                return response.data.data;
            },
            staleTime: 2 * 60 * 1000 // 2 minutes — reviews stale faster than entity data
        });
    }

    /** Fetches the pending subset of the review list. */
    function usePendingReviewsQuery({ filters, ...params }: PendingReviewsQueryParams = {}) {
        return useReviewsQuery({ ...params, filters: { status: 'PENDING', ...filters } });
    }

    // ------------------------------------------------------------------
    // Composite return
    // ------------------------------------------------------------------
    return {
        // Standard CRUD (forwarded from createEntityHooks)
        ...crudHooks,

        // Listing-specific hooks
        useAssignOwnerMutation,
        useVerifyMutation,
        useModerateReviewMutation,
        useReviewsQuery,
        usePendingReviewsQuery,

        // Expose query keys for external invalidation
        queryKeys
    };
}

/**
 * Type helper to extract the full hook set produced by `createListingEntityHooks`.
 *
 * @typeParam TData - Entity shape used when calling the factory.
 */
export type ListingEntityHooks<TData extends { id: string }> = ReturnType<
    typeof createListingEntityHooks<TData>
>;
