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
    AccountCreateInput,
    AccountCreateResult,
    AccountDraftListings,
    AccountInviteInput,
    ActingAs
} from '@repo/schemas';
import { apiClient } from './client';
import type { ApiResult, PaginatedResponse } from './types';

const BASE = '/api/v1/protected';

interface Change {
    readonly id: string;
    readonly status: AccountAccessStatus;
}

/** Requests, grants, stays and the owner's history. */
export const accountAccessApi = {
    request(body: AccountAccessRequestInput): Promise<ApiResult<{ readonly sent: true }>> {
        return apiClient.postProtected({ path: `${BASE}/account-access/requests`, body });
    },
    mine(): Promise<ApiResult<PaginatedResponse<AccountAccessMineItem>>> {
        return apiClient.getListProtected({
            path: `${BASE}/account-access/mine`,
            params: { pageSize: 100 }
        });
    },
    enter(body: AccountAccessEnterInput): Promise<ApiResult<ActingAs>> {
        return apiClient.postProtected({ path: `${BASE}/account-access/sessions`, body });
    },
    exit(): Promise<ApiResult<{ readonly restored: boolean }>> {
        return apiClient.postProtected({ path: '/api/v1/public/auth/act-as/exit' });
    },
    managed(params: {
        readonly status: AccountAccessStatus;
        readonly page: number;
    }): Promise<ApiResult<PaginatedResponse<AccountAccessManagedItem>>> {
        return apiClient.getListProtected({ path: `${BASE}/account-access/requests`, params });
    },
    approve({
        id,
        ...body
    }: AccountAccessApproveInput & { readonly id: string }): Promise<ApiResult<Change>> {
        return apiClient.postProtected({
            path: `${BASE}/account-access/requests/${id}/approve`,
            body
        });
    },
    reject({ id }: { readonly id: string }): Promise<ApiResult<Change>> {
        return apiClient.postProtected({ path: `${BASE}/account-access/requests/${id}/reject` });
    },
    assign(body: AccountAccessAssignInput): Promise<ApiResult<Change>> {
        return apiClient.postProtected({ path: `${BASE}/account-access/grants`, body });
    },
    revoke({ id }: { readonly id: string }): Promise<ApiResult<Change>> {
        return apiClient.delete({ path: `${BASE}/account-access/grants/${id}` });
    },
    createAccount(body: AccountCreateInput): Promise<ApiResult<AccountCreateResult>> {
        return apiClient.postProtected({ path: `${BASE}/account-access/accounts`, body });
    },
    drafts({
        accountId
    }: {
        readonly accountId: string;
    }): Promise<ApiResult<AccountDraftListings>> {
        return apiClient.getProtected({
            path: `${BASE}/account-access/accounts/${accountId}/listings`
        });
    },
    invite({
        accountId,
        ...body
    }: AccountInviteInput & {
        readonly accountId: string;
    }): Promise<ApiResult<{ readonly expiresAt: string }>> {
        return apiClient.postProtected({
            path: `${BASE}/account-access/accounts/${accountId}/invite`,
            body
        });
    },
    changeEmail({
        accountId,
        email
    }: {
        readonly accountId: string;
        readonly email: string;
    }): Promise<ApiResult<{ readonly email: string }>> {
        return apiClient.patch({
            path: `${BASE}/account-access/accounts/${accountId}/email`,
            body: { email }
        });
    },
    history(params: { readonly page: number }): Promise<ApiResult<AccountAccessHistory>> {
        return apiClient.getProtected({ path: `${BASE}/account-access/history`, params });
    },
    revokeOwn({ id }: { readonly id: string }): Promise<ApiResult<Change>> {
        return apiClient.delete({ path: `${BASE}/account-access/history/grants/${id}` });
    }
};
