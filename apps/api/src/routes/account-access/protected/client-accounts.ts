/**
 * Accounts an operator creates for a customer, until the customer claims them (HOS-354 §6.7).
 *
 * @module routes/account-access/protected/client-accounts
 */

import {
    AccountCreateInputSchema,
    AccountCreateResultSchema,
    AccountDraftListingsSchema,
    AccountEmailInputSchema,
    AccountEmailResultSchema,
    AccountInviteInputSchema,
    AccountInviteResultSchema,
    PermissionEnum
} from '@repo/schemas';
import type { Context } from 'hono';
import { z } from 'zod';
import { createSlidingWindowPerUserRateLimit } from '../../../middlewares/rate-limit';
import {
    changeClientEmail,
    createClientAccount,
    inviteClient,
    listClientDrafts
} from '../../../services/account-claim/client-account.service';
import { getActorFromContext } from '../../../utils/actor';
import { createProtectedRoute } from '../../../utils/route-factory';
import { NO_STORE } from './operator';

const DAY = 24 * 60 * 60 * 1000;
const TAGS = ['Account access'];
const requiredPermissions = [PermissionEnum.ACCOUNT_ACT_AS_CREATE];
const AccountParam = { id: z.string().uuid() };

const perDay = (max: number, name: string) => ({
    middlewares: [
        createSlidingWindowPerUserRateLimit({
            windowMs: DAY,
            max,
            keyPrefix: `account-access:${name}`
        })
    ]
});

/** `POST /accounts`: a taken email answers 409 and that account is not touched. */
export const createClientAccountRoute = createProtectedRoute({
    method: 'post',
    path: '/accounts',
    actAs: 'DENY',
    summary: 'Create an account for a customer',
    description: 'No password, no mail and no claim. The creator gets access to it.',
    tags: TAGS,
    requiredPermissions,
    requestBody: AccountCreateInputSchema,
    responseSchema: AccountCreateResultSchema,
    options: perDay(30, 'create'),
    handler: async (c: Context, _params, body) =>
        createClientAccount({
            operatorId: getActorFromContext(c).id,
            data: AccountCreateInputSchema.parse(body),
            now: new Date()
        })
});

/** `GET /accounts/{id}/listings`: what the claim of an unclaimed account could publish. */
export const listClientDraftsRoute = createProtectedRoute({
    method: 'get',
    path: '/accounts/{id}/listings',
    summary: 'List the drafts of an unclaimed account',
    description: 'Every draft, whether it is complete and whether it was already chosen.',
    tags: TAGS,
    requiredPermissions,
    requestParams: AccountParam,
    responseSchema: AccountDraftListingsSchema,
    handler: async (c: Context, params) => {
        c.header('Cache-Control', NO_STORE);
        return listClientDrafts({
            operatorId: getActorFromContext(c).id,
            accountId: String(params.id),
            now: new Date()
        });
    }
});

/** `POST /accounts/{id}/invite`: mails the claim link. The answer never carries it. */
export const inviteClientRoute = createProtectedRoute({
    method: 'post',
    path: '/accounts/{id}/invite',
    actAs: 'DENY',
    summary: 'Send the claim link',
    description: 'Stores which listings the claim publishes. The previous link stops working.',
    tags: TAGS,
    requiredPermissions,
    requestParams: AccountParam,
    requestBody: AccountInviteInputSchema,
    responseSchema: AccountInviteResultSchema,
    successStatusCode: 200,
    options: perDay(60, 'invite'),
    handler: async (c: Context, params, body) =>
        inviteClient({
            operatorId: getActorFromContext(c).id,
            accountId: String(params.id),
            listings: AccountInviteInputSchema.parse(body).listings,
            now: new Date()
        })
});

/** `PATCH /accounts/{id}/email`: only while nobody claimed it. */
export const changeClientEmailRoute = createProtectedRoute({
    method: 'patch',
    path: '/accounts/{id}/email',
    actAs: 'DENY',
    summary: 'Fix the email of an unclaimed account',
    description: 'The link sent to the previous address stops working.',
    tags: TAGS,
    requiredPermissions,
    requestParams: AccountParam,
    requestBody: AccountEmailInputSchema,
    responseSchema: AccountEmailResultSchema,
    options: perDay(30, 'email'),
    handler: async (c: Context, params, body) =>
        changeClientEmail({
            operatorId: getActorFromContext(c).id,
            accountId: String(params.id),
            email: AccountEmailInputSchema.parse(body).email,
            now: new Date()
        })
});
