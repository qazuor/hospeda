/**
 * @file useExperienceQuery.ts
 * TanStack Query hooks for experience CRUD operations (SPEC-240 T-028).
 *
 * These hooks are produced by `createListingEntityHooks` — they cover all
 * standard CRUD mutations (create, update, delete, restore) plus the
 * listing-specific extras (assign-owner, moderate-review, pending-reviews).
 *
 * Individual named exports are provided for import ergonomics in components
 * and column factories.
 */

import type { ExperienceAdmin, ExperienceReview } from '@repo/schemas';
import { createListingEntityHooks } from '@/features/listing';

// ---------------------------------------------------------------------------
// Factory — produces all CRUD + listing hooks for the experience entity
// ---------------------------------------------------------------------------

/**
 * Full set of CRUD + listing hooks for experience listings.
 *
 * @example
 * ```ts
 * const { useGetById, useCreate, useUpdate } = experienceHooks;
 * ```
 */
export const experienceHooks = createListingEntityHooks<ExperienceAdmin, ExperienceReview>({
    entityName: 'experiences',
    apiEndpoint: '/api/v1/admin/experiences'
});

// ---------------------------------------------------------------------------
// Individual named exports (mirrors venue pattern for import ergonomics)
// ---------------------------------------------------------------------------

/**
 * Fetches a single experience listing by ID.
 *
 * @param id - UUID of the experience entity
 * @param options - Optional query options
 * @returns TanStack Query result with `ExperienceAdmin` data
 */
export const useExperienceQuery = (id: string, options?: { enabled?: boolean }) =>
    experienceHooks.useDetail(id, options);

/**
 * Mutation hook to create a new experience listing.
 *
 * @returns TanStack Query `UseMutationResult`
 */
export const useCreateExperienceMutation = () => experienceHooks.useCreate();

/**
 * Mutation hook to update (PATCH) an existing experience listing.
 *
 * @returns TanStack Query `UseMutationResult`
 */
export const useUpdateExperienceMutation = () =>
    experienceHooks.useUpdate({ errorNotice: 'silent' });

/**
 * Mutation hook to reassign the owner of an experience listing.
 *
 * @returns TanStack Query `UseMutationResult`
 */
export const useAssignExperienceOwnerMutation = () => experienceHooks.useAssignOwnerMutation();

/**
 * Mutation hook to moderate a review on an experience listing.
 *
 * @returns TanStack Query `UseMutationResult`
 */
export const useModerateExperienceReviewMutation = () =>
    experienceHooks.useModerateReviewMutation();

/**
 * Query hook to fetch reviews pending moderation for one experience listing.
 *
 * `experienceId` is required (HOS-2051): the per-listing moderation panel
 * passes its own listing's id, so the list is scoped to that listing
 * server-side (`GET /api/v1/admin/experiences/reviews?status=PENDING&experienceId=…`).
 * Making it a compile-time requirement stops a panel from silently listing
 * every experience's pending reviews again.
 *
 * @param params - `experienceId` (required) plus optional pagination
 * @returns TanStack Query `UseQueryResult`
 */
export const useExperiencePendingReviewsQuery = ({
    experienceId,
    page,
    pageSize
}: {
    readonly experienceId: string;
    readonly page?: number;
    readonly pageSize?: number;
}) => experienceHooks.usePendingReviewsQuery({ page, pageSize, filters: { experienceId } });

/**
 * Verify mutation of one experience row, in the shape the inline verified cell expects
 * (HOS-3048). Hits the dedicated `POST /api/v1/admin/experiences/:id/verify` endpoint.
 *
 * @param id - UUID of the experience listing.
 * @returns `mutateAsync({ isVerified })` plus the pending flag.
 */
export const useVerifyExperienceMutation = (id: string) => {
    const mutation = experienceHooks.useVerifyMutation();
    return {
        mutateAsync: ({ isVerified }: { isVerified: boolean }) =>
            mutation.mutateAsync({ id, isVerified }),
        isPending: mutation.isPending
    };
};
