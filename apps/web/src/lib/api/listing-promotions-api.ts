/**
 * Owner-managed promotion endpoints of the promotable listing verticals: venue
 * (HOS-2271) and experience (HOS-2705). Kept in a sibling module so the
 * protected-endpoints file does not grow; `endpoints-protected.ts` re-exports both.
 */
import type { ExperiencePromotionListOutput, VenuePromotionListOutput } from '@repo/schemas';
import { apiClient } from './client';
import type { ApiResult } from './types';

const PROTECTED = '/api/v1/protected';

/**
 * Builds the owner-managed promotion endpoints of one promotable vertical. Venue
 * (HOS-2271) and experience (HOS-2705) share one contract; only the URL segment
 * and the list output type change.
 */
export function createListingPromotionsApi<TList>({
    segment
}: {
    readonly segment: 'venues' | 'experiences';
}) {
    const base = ({ id }: { readonly id: string }): string =>
        `${PROTECTED}/${segment}/${id}/promotions`;
    return {
        /** List every owner-managed promotion of a listing with quota metadata. */
        list({ id }: { readonly id: string }): Promise<ApiResult<TList>> {
            return apiClient.getProtected({ path: base({ id }) });
        },
        /** Create a promotion. */
        create({
            id,
            body
        }: {
            readonly id: string;
            readonly body: Record<string, unknown>;
        }): Promise<ApiResult<unknown>> {
            return apiClient.postProtected({ path: base({ id }), body });
        },
        /** Replace a promotion. */
        update({
            id,
            promotionId,
            body
        }: {
            readonly id: string;
            readonly promotionId: string;
            readonly body: Record<string, unknown>;
        }): Promise<ApiResult<unknown>> {
            return apiClient.put({ path: `${base({ id })}/${promotionId}`, body });
        },
        /** Change a promotion's lifecycle state. */
        patch({
            id,
            promotionId,
            body
        }: {
            readonly id: string;
            readonly promotionId: string;
            readonly body: Record<string, unknown>;
        }): Promise<ApiResult<unknown>> {
            return apiClient.patch({ path: `${base({ id })}/${promotionId}`, body });
        },
        /** Soft-delete a promotion. */
        remove({
            id,
            promotionId
        }: {
            readonly id: string;
            readonly promotionId: string;
        }): Promise<ApiResult<{ readonly success: boolean }>> {
            return apiClient.delete({ path: `${base({ id })}/${promotionId}` });
        }
    };
}

/** Venue-scoped promotion endpoints (HOS-2271). */
export const venuePromotionsApi = createListingPromotionsApi<VenuePromotionListOutput>({
    segment: 'venues'
});

/** Experience-scoped promotion endpoints (HOS-2705). */
export const experiencePromotionsApi = createListingPromotionsApi<ExperiencePromotionListOutput>({
    segment: 'experiences'
});
