/**
 * @file endpoints-account-access.ts
 * @description API calls of the access to other people's accounts (HOS-354 §7).
 */

import type {
    AccountAccessApproveInput,
    AccountAccessAssignInput,
    AccountAccessEnterInput,
    AccountAccessHistory,
    AccountAccessManagedItem,
    AccountAccessMineItem,
    AccountAccessRequestInput,
    AccountAccessStatus,
    ActingAs
} from '@repo/schemas';
import { apiClient } from './client';
import type { ApiResult, PaginatedResponse } from './types';

const BASE = '/api/v1/protected/account-access';

interface Change {
    readonly id: string;
    readonly status: AccountAccessStatus;
}

/** Requests, grants, stays and the owner's history. */
export const accountAccessApi = {
    request(body: AccountAccessRequestInput): Promise<ApiResult<{ readonly sent: true }>> {
        return apiClient.postProtected({ path: `${BASE}/requests`, body });
    },
    mine(): Promise<ApiResult<PaginatedResponse<AccountAccessMineItem>>> {
        return apiClient.getListProtected({ path: `${BASE}/mine`, params: { pageSize: 100 } });
    },
    enter(body: AccountAccessEnterInput): Promise<ApiResult<ActingAs>> {
        return apiClient.postProtected({ path: `${BASE}/sessions`, body });
    },
    exit(): Promise<ApiResult<{ readonly restored: boolean }>> {
        return apiClient.postProtected({ path: '/api/v1/public/auth/act-as/exit' });
    },
    managed(params: {
        readonly status: AccountAccessStatus;
        readonly page: number;
    }): Promise<ApiResult<PaginatedResponse<AccountAccessManagedItem>>> {
        return apiClient.getListProtected({ path: `${BASE}/requests`, params });
    },
    approve({
        id,
        ...body
    }: AccountAccessApproveInput & { readonly id: string }): Promise<ApiResult<Change>> {
        return apiClient.postProtected({ path: `${BASE}/requests/${id}/approve`, body });
    },
    reject({ id }: { readonly id: string }): Promise<ApiResult<Change>> {
        return apiClient.postProtected({ path: `${BASE}/requests/${id}/reject` });
    },
    assign(body: AccountAccessAssignInput): Promise<ApiResult<Change>> {
        return apiClient.postProtected({ path: `${BASE}/grants`, body });
    },
    revoke({ id }: { readonly id: string }): Promise<ApiResult<Change>> {
        return apiClient.delete({ path: `${BASE}/grants/${id}` });
    },
    history(params: { readonly page: number }): Promise<ApiResult<AccountAccessHistory>> {
        return apiClient.getProtected({ path: `${BASE}/history`, params });
    },
    revokeOwn({ id }: { readonly id: string }): Promise<ApiResult<Change>> {
        return apiClient.delete({ path: `${BASE}/history/grants/${id}` });
    }
};
