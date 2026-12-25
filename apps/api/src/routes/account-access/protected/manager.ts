/**
 * Who may enter whose account, decided by a manager (HOS-354 §6.2).
 *
 * @module routes/account-access/protected/manager
 */

import {
    type AccountAccessApproveInput,
    AccountAccessApproveInputSchema,
    type AccountAccessAssignInput,
    AccountAccessAssignInputSchema,
    AccountAccessChangeResultSchema,
    AccountAccessListQuerySchema,
    AccountAccessManagedItemSchema,
    type AccountAccessStatus,
    PermissionEnum
} from '@repo/schemas';
import type { Context } from 'hono';
import { z } from 'zod';
import { getAccountAccessService } from '../../../services/account-access/account-access';
import { notifyAccessDecided } from '../../../services/account-access/account-access-notices';
import { getActorFromContext } from '../../../utils/actor';
import { extractPaginationParams, getPaginationResponse } from '../../../utils/pagination';
import { createProtectedListRoute, createProtectedRoute } from '../../../utils/route-factory';
import { NO_STORE } from './operator';

const managed = {
    tags: ['Account access'],
    requiredPermissions: [PermissionEnum.ACCOUNT_ACT_AS_MANAGE]
};
const withId = { requestParams: { id: z.string().uuid() } };

/** `GET /requests`: every request and access. */
export const listAccountAccessRoute = createProtectedListRoute({
    ...managed,
    method: 'get',
    path: '/requests',
    summary: 'List account access requests and grants',
    description: 'Requests and accesses, telling if each account exists and if it is staff.',
    requestQuery: AccountAccessListQuerySchema.shape,
    responseSchema: AccountAccessManagedItemSchema,
    handler: async (c: Context, _params, _body, query) => {
        const { page, pageSize } = extractPaginationParams(query ?? {});
        const { items, total } = await getAccountAccessService().listManaged({
            status: query?.status as AccountAccessStatus | undefined,
            page,
            pageSize,
            now: new Date()
        });
        c.header('Cache-Control', NO_STORE);
        return { items: [...items], pagination: getPaginationResponse(total, { page, pageSize }) };
    }
});

/** `POST /requests/{id}/approve`. */
export const approveAccountAccessRoute = createProtectedRoute({
    ...managed,
    ...withId,
    method: 'post',
    path: '/requests/{id}/approve',
    actAs: 'DENY',
    summary: 'Approve an account access request',
    description: 'Gives the access, optionally with an expiry, and tells the operator.',
    requestBody: AccountAccessApproveInputSchema,
    responseSchema: AccountAccessChangeResultSchema,
    successStatusCode: 200,
    handler: async (c: Context, params, body) => {
        const grant = await getAccountAccessService().approve({
            managerId: getActorFromContext(c).id,
            grantId: params.id as string,
            expiresInDays: (body as AccountAccessApproveInput).expiresInDays,
            now: new Date()
        });
        await notifyAccessDecided({ grant });
        return grant;
    }
});

/** `POST /requests/{id}/reject`. */
export const rejectAccountAccessRoute = createProtectedRoute({
    ...managed,
    ...withId,
    method: 'post',
    path: '/requests/{id}/reject',
    actAs: 'DENY',
    summary: 'Reject an account access request',
    description: 'Closes the request and tells the operator.',
    responseSchema: AccountAccessChangeResultSchema,
    successStatusCode: 200,
    handler: async (c: Context, params) => {
        const grant = await getAccountAccessService().reject({
            managerId: getActorFromContext(c).id,
            grantId: params.id as string,
            now: new Date()
        });
        await notifyAccessDecided({ grant });
        return grant;
    }
});

/** `POST /grants`: access without a request. */
export const assignAccountAccessRoute = createProtectedRoute({
    ...managed,
    method: 'post',
    path: '/grants',
    actAs: 'DENY',
    summary: 'Assign a customer account to an operator',
    description: 'Gives an access nobody asked for, replacing the one in force for the pair.',
    requestBody: AccountAccessAssignInputSchema,
    responseSchema: AccountAccessChangeResultSchema,
    handler: async (c: Context, _params, body) => {
        const grant = await getAccountAccessService().assign({
            managerId: getActorFromContext(c).id,
            data: body as AccountAccessAssignInput,
            now: new Date()
        });
        await notifyAccessDecided({ grant });
        return grant;
    }
});

/** `DELETE /grants/{id}`: revokes, and closes the stays in course. */
export const revokeAccountAccessRoute = createProtectedRoute({
    ...managed,
    ...withId,
    method: 'delete',
    path: '/grants/{id}',
    actAs: 'DENY',
    summary: 'Revoke an account access',
    description: 'Takes the access away. The operator is out on their next request.',
    responseSchema: AccountAccessChangeResultSchema,
    successStatusCode: 200,
    handler: async (c: Context, params) =>
        getAccountAccessService().revoke({
            revokedById: getActorFromContext(c).id,
            grantId: params.id as string,
            now: new Date()
        })
});
