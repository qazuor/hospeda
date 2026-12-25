/**
 * What the customer does with a claim link (HOS-354 §6.7): `/api/v1/public/account-claim`.
 * The token travels in the body, and any link that is worth nothing answers the same 404.
 *
 * @module routes/account-claim/public
 */

import {
    AccountClaimInputSchema,
    AccountClaimRejectResultSchema,
    AccountClaimResultSchema,
    AccountClaimTokenInputSchema,
    AccountClaimViewSchema
} from '@repo/schemas';
import type { Context } from 'hono';
import {
    claimAccount,
    rejectClaim,
    viewClaim
} from '../../../services/account-claim/account-claim.service';
import { createRouter } from '../../../utils/create-app';
import { createPublicRoute } from '../../../utils/route-factory';

const NO_STORE = 'private, no-store';
const TAGS = ['Account claim'];
const limit = (requests: number) => ({ customRateLimit: { requests, windowMs: 60_000 } });

/** `POST /view`: opening the link does not use it up. */
export const viewAccountClaimRoute = createPublicRoute({
    method: 'post',
    path: '/view',
    actAs: 'DENY',
    summary: 'Read what a claim link offers',
    description: 'The account and the listings its claim publishes. It is a read.',
    tags: TAGS,
    requestBody: AccountClaimTokenInputSchema,
    responseSchema: AccountClaimViewSchema,
    successStatusCode: 200,
    options: limit(30),
    handler: async (c: Context, _params, body) => {
        c.header('Cache-Control', NO_STORE);
        const { token } = AccountClaimTokenInputSchema.parse(body);
        return viewClaim({ token, now: new Date() });
    }
});

/** `POST /`: claims the account, publishes and signs the customer in. */
export const claimAccountRoute = createPublicRoute({
    method: 'post',
    path: '/',
    actAs: 'DENY',
    summary: 'Claim an account',
    description: 'Sets the password, accepts the terms and publishes the chosen listings.',
    tags: TAGS,
    requestBody: AccountClaimInputSchema,
    responseSchema: AccountClaimResultSchema,
    successStatusCode: 200,
    options: limit(10),
    handler: async (c: Context, _params, body) => {
        c.header('Cache-Control', NO_STORE);
        return claimAccount({ c, data: AccountClaimInputSchema.parse(body), now: new Date() });
    }
});

/** `POST /reject`: the customer never asked for the account. */
export const rejectAccountClaimRoute = createPublicRoute({
    method: 'post',
    path: '/reject',
    actAs: 'DENY',
    summary: 'Remove an account that was not asked for',
    description: 'Removes the account and the listings prepared in it.',
    tags: TAGS,
    requestBody: AccountClaimTokenInputSchema,
    responseSchema: AccountClaimRejectResultSchema,
    successStatusCode: 200,
    options: limit(10),
    handler: async (c: Context, _params, body) => {
        c.header('Cache-Control', NO_STORE);
        const { token } = AccountClaimTokenInputSchema.parse(body);
        return rejectClaim({ token, now: new Date() });
    }
});

const app = createRouter();
app.route('/', viewAccountClaimRoute);
app.route('/', claimAccountRoute);
app.route('/', rejectAccountClaimRoute);

/** Claim routes. */
export const publicAccountClaimRoutes = app;
