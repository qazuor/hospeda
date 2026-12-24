/**
 * What the owner of an account sees about support entering it, and how they stop it
 * (HOS-354 §6.6). It names nobody. No permission: every account sees only its own.
 *
 * @module routes/account-access/protected/history
 */

import {
    AccountAccessChangeResultSchema,
    AccountAccessHistorySchema,
    AccountAccessListQuerySchema
} from '@repo/schemas';
import type { Context } from 'hono';
import { z } from 'zod';
import { getAccountAccessService } from '../../../services/account-access/account-access';
import { getActorFromContext } from '../../../utils/actor';
import { extractPaginationParams } from '../../../utils/pagination';
import { createProtectedRoute } from '../../../utils/route-factory';
import { NO_STORE } from './operator';

/** `GET /history`. */
export const accountAccessHistoryRoute = createProtectedRoute({
    method: 'get',
    path: '/history',
    emailUnverifiedOperation: 'READ_OWN',
    summary: 'See who can enter my account and when somebody did',
    description: 'Accesses in force and past stays of the own account, without naming anybody.',
    tags: ['Account access'],
    requestQuery: AccountAccessListQuerySchema.omit({ status: true }).shape,
    responseSchema: AccountAccessHistorySchema,
    handler: async (c: Context, _params, _body, query) => {
        const { page, pageSize } = extractPaginationParams(query ?? {});
        c.header('Cache-Control', NO_STORE);
        return getAccountAccessService().history({
            subjectId: getActorFromContext(c).id,
            page,
            pageSize,
            now: new Date()
        });
    }
});

/** `DELETE /history/grants/{id}`: the owner takes an access to their account away. */
export const revokeOwnAccountAccessRoute = createProtectedRoute({
    method: 'delete',
    path: '/history/grants/{id}',
    actAs: 'DENY',
    summary: 'Revoke an access to my account',
    description: 'Takes away one access to the own account. Any other one answers 404.',
    tags: ['Account access'],
    requestParams: { id: z.string().uuid() },
    responseSchema: AccountAccessChangeResultSchema,
    successStatusCode: 200,
    handler: async (c: Context, params) => {
        const { id } = getActorFromContext(c);
        return getAccountAccessService().revoke({
            revokedById: id,
            subjectId: id,
            grantId: params.id as string,
            now: new Date()
        });
    }
});
