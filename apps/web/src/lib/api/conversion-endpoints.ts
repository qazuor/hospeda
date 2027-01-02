/**
 * Protected endpoints of the proposal to join an owner's listings into a complex or hotel (HOS-55):
 * read it, accept it, decline it.
 *
 * @module lib/api/conversion-endpoints
 */
import type { AcceptConversionBody, OwnerConversion, OwnerConversionDetail } from '@repo/schemas';
import { apiClient } from './client';
import type { ApiResult } from './types';

/** The address of the proposal of one listing. */
function conversionPath({ accommodationId }: { readonly accommodationId: string }): string {
    return `/api/v1/protected/accommodations/${encodeURIComponent(accommodationId)}/conversion`;
}

/** What an answer needs. The listing is always the one that stays: from another one it is a 404. */
interface ConversionAnswer {
    readonly targetAccommodationId: string;
    readonly conversionId: string;
}

/** Reads and answers the open proposal of a listing. */
export const conversionApi = {
    /**
     * `GET /:id/conversion`: the open proposal, from any listing that takes part in it. `null` when
     * there is none, also once it was declined, cancelled or applied.
     *
     * @param input.accommodationId - Any listing of the proposal
     * @param input.cookieHeader - The session, when a page asks from the server
     */
    read({
        accommodationId,
        cookieHeader
    }: {
        readonly accommodationId: string;
        readonly cookieHeader?: string;
    }): Promise<ApiResult<OwnerConversionDetail | null>> {
        return apiClient.getProtected({ path: conversionPath({ accommodationId }), cookieHeader });
    },

    /**
     * `POST /:id/conversion/:conversionId/accept`.
     *
     * @param input.planHash - The one that came with what the owner has on the screen
     */
    accept({
        targetAccommodationId,
        conversionId,
        planHash
    }: ConversionAnswer & AcceptConversionBody): Promise<ApiResult<OwnerConversion>> {
        return apiClient.postProtected({
            path: `${conversionPath({ accommodationId: targetAccommodationId })}/${encodeURIComponent(conversionId)}/accept`,
            body: { planHash }
        });
    },

    /** `POST /:id/conversion/:conversionId/decline`. */
    decline({
        targetAccommodationId,
        conversionId
    }: ConversionAnswer): Promise<ApiResult<OwnerConversion>> {
        return apiClient.postProtected({
            path: `${conversionPath({ accommodationId: targetAccommodationId })}/${encodeURIComponent(conversionId)}/decline`
        });
    }
};
