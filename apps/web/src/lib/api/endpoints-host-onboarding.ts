/**
 * Protected endpoints of the publish flow of a complex or hotel (HOS-55). Kept
 * beside the other split `endpoints-*.ts` files instead of inside the oversized
 * `endpoints-protected.ts`.
 */
import type { AccommodationCreateDraftHttp } from '@repo/schemas';
import { apiClient } from './client';
import type { ApiResult } from './types';

const PROTECTED = '/api/v1/protected';

/** The creation writes several rows in one transaction, so it gets more than the default 10s. */
const CREATE_DRAFT_TIMEOUT_MS = 30_000;

/** What `POST /host-onboarding/start` answers. */
export interface HostOnboardingStartResponse {
    readonly status: string;
    readonly accommodationId: string | null;
    readonly accommodationSlug: string | null;
}

/** Creates listing drafts from the publish page. */
export const hostOnboardingDraftApi = {
    /**
     * `POST /api/v1/protected/host-onboarding/start`.
     *
     * @param input.draft - The validated draft
     * @returns The created draft, or the API error (`status: 0` when the network failed)
     */
    start({
        draft
    }: {
        readonly draft: AccommodationCreateDraftHttp;
    }): Promise<ApiResult<HostOnboardingStartResponse>> {
        return apiClient.postProtected({
            path: `${PROTECTED}/host-onboarding/start`,
            body: draft,
            timeoutMs: CREATE_DRAFT_TIMEOUT_MS
        });
    }
};
