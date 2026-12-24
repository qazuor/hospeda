/**
 * What an operator does about customers' accounts (HOS-354 §6.2, §6.3): ask, see their own
 * accesses and enter.
 *
 * @module routes/account-access/protected/operator
 */

import {
    type AccountAccessEnterInput,
    AccountAccessEnterInputSchema,
    AccountAccessListQuerySchema,
    AccountAccessMineItemSchema,
    type AccountAccessRequestInput,
    AccountAccessRequestInputSchema,
    AccountAccessRequestResultSchema,
    ActingAsSchema,
    PermissionEnum
} from '@repo/schemas';
import type { Context } from 'hono';
import { createSlidingWindowPerUserRateLimit } from '../../../middlewares/rate-limit';
import {
    enterAccount,
    getAccountAccessService
} from '../../../services/account-access/account-access';
import { notifyAccessRequested } from '../../../services/account-access/account-access-notices';
import { getActorFromContext } from '../../../utils/actor';
import { extractPaginationParams, getPaginationResponse } from '../../../utils/pagination';
import { createProtectedListRoute, createProtectedRoute } from '../../../utils/route-factory';

const HOUR = 60 * 60 * 1000;
const TAGS = ['Account access'];
export const NO_STORE = 'private, no-store';

/** `POST /requests`: the answer is the same whether or not the account exists. */
export const requestAccountAccessRoute = createProtectedRoute({
    method: 'post',
    path: '/requests',
    actAs: 'DENY',
    summary: 'Ask for access to a customer account',
    description: 'Stores a request for the exact email. The answer never tells if it exists.',
    tags: TAGS,
    requiredPermissions: [PermissionEnum.ACCOUNT_ACT_AS],
    requestBody: AccountAccessRequestInputSchema,
    responseSchema: AccountAccessRequestResultSchema,
    successStatusCode: 200,
    options: {
        middlewares: [
            createSlidingWindowPerUserRateLimit({
                windowMs: HOUR,
                max: 20,
                keyPrefix: 'account-access:request'
            })
        ]
    },
    handler: async (c: Context, _params, body) => {
        const { grant } = await getAccountAccessService().request({
            operatorId: getActorFromContext(c).id,
            data: body as AccountAccessRequestInput
        });
        if (grant) await notifyAccessRequested({ grant });
        return { sent: true as const };
    }
});

/** `GET /mine`: the operator's own requests and accesses. */
export const listMyAccountAccessRoute = createProtectedListRoute({
    method: 'get',
    path: '/mine',
    summary: 'List my accesses to customer accounts',
    description: 'Own requests and accesses. A pending one does not tell if the account exists.',
    tags: TAGS,
    requiredPermissions: [PermissionEnum.ACCOUNT_ACT_AS],
    requestQuery: AccountAccessListQuerySchema.omit({ status: true }).shape,
    responseSchema: AccountAccessMineItemSchema,
    handler: async (c: Context, _params, _body, query) => {
        const { page, pageSize } = extractPaginationParams(query ?? {});
        const { items, total } = await getAccountAccessService().listMine({
            operatorId: getActorFromContext(c).id,
            page,
            pageSize,
            now: new Date()
        });
        c.header('Cache-Control', NO_STORE);
        return { items: [...items], pagination: getPaginationResponse(total, { page, pageSize }) };
    }
});

/** `POST /sessions`: enters the account. An unknown and a forbidden one answer the same 404. */
export const enterAccountRoute = createProtectedRoute({
    method: 'post',
    path: '/sessions',
    actAs: 'DENY',
    summary: 'Enter a customer account',
    description: 'Replaces the session with one inside the account, for a limited time.',
    tags: TAGS,
    anyOfPermissions: [[PermissionEnum.ACCOUNT_ACT_AS, PermissionEnum.ACCOUNT_ACT_AS_MANAGE]],
    requestBody: AccountAccessEnterInputSchema,
    responseSchema: ActingAsSchema,
    options: {
        middlewares: [
            createSlidingWindowPerUserRateLimit({
                windowMs: HOUR,
                max: 60,
                keyPrefix: 'account-access:enter'
            })
        ]
    },
    handler: async (c: Context, _params, body) => {
        c.header('Cache-Control', NO_STORE);
        return enterAccount({
            c,
            operatorId: getActorFromContext(c).id,
            data: body as AccountAccessEnterInput
        });
    }
});
