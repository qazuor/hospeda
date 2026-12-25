/**
 * @file endpoints-account-claim.ts
 * @description API calls of the customer who opens a claim link (HOS-354 §6.7). The token
 * travels in the body, never in an address.
 */

import type { AccountClaimInput, AccountClaimResult, AccountClaimView } from '@repo/schemas';
import { apiClient } from './client';
import type { ApiResult } from './types';

const BASE = '/api/v1/public/account-claim';

/** What a claim link allows. */
export const accountClaimApi = {
    view(body: { readonly token: string }): Promise<ApiResult<AccountClaimView>> {
        return apiClient.post({ path: `${BASE}/view`, body });
    },
    /** With credentials: its answer signs the customer in, and the browser must keep that cookie. */
    claim(body: AccountClaimInput): Promise<ApiResult<AccountClaimResult>> {
        return apiClient.postProtected({ path: BASE, body });
    },
    reject(body: { readonly token: string }): Promise<ApiResult<{ readonly removed: true }>> {
        return apiClient.post({ path: `${BASE}/reject`, body });
    }
};
