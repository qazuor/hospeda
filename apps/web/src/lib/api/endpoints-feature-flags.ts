/**
 * Protected endpoint with the feature flags evaluated for the signed-in account.
 */
import { apiClient } from './client';
import type { ApiResult } from './types';

/** Reads the feature flags of the current account. */
export const featureFlagsApi = {
    /**
     * `GET /api/v1/protected/feature-flags/me`.
     *
     * @returns Each flag key with whether it is on for this account
     */
    getMine(): Promise<ApiResult<Readonly<Record<string, boolean>>>> {
        return apiClient.getProtected({ path: '/api/v1/protected/feature-flags/me' });
    }
};
