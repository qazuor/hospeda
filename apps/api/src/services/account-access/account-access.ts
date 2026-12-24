/**
 * Production wiring of the account access service, plus entering and leaving a customer's
 * account, which need the request's cookies (HOS-354 §6.3).
 *
 * @module services/account-access/account-access
 */

import type { AccountAccessEnterInput, ActingAs } from '@repo/schemas';
import { AccountAccessService, actAsExpiry, getUserRoles } from '@repo/service-core';
import type { Context } from 'hono';
import { getAuth } from '../../lib/auth';
import { ACT_AS_OPERATOR_COOKIE } from '../../lib/auth-act-as-plugin';
import { resolveEffectivePermissions } from '../../middlewares/actor';
import { apiLogger } from '../../utils/logger';

let service: AccountAccessService | null = null;

/** The shared service. Permissions are read uncached: a revoked one stops working at once. */
export const getAccountAccessService = (): AccountAccessService => {
    service ??= new AccountAccessService({
        logger: apiLogger,
        readPermissions: async ({ userId }) => {
            const roles = await getUserRoles({ userId });
            const { permissions } = await resolveEffectivePermissions({
                userId,
                roles,
                read: 'uncached'
            });
            return permissions;
        }
    });
    return service;
};

const forwardCookies = (c: Context, headers: Headers): void => {
    for (const cookie of headers.getSetCookie()) c.header('Set-Cookie', cookie, { append: true });
};

/** Whether the request carries the operator's kept session. It proves nothing by itself. */
export const hasOperatorCookie = (c: Context): boolean =>
    (c.req.header('cookie') ?? '').includes(`${ACT_AS_OPERATOR_COOKIE}=`);

/**
 * Enters a customer's account: decides, creates the session, records the stay and only then
 * hands the cookies over. If the stay cannot be recorded nothing is sent, and a session
 * without its record is refused anyway.
 *
 * @param input.c - The operator's request; the new cookies are set on its response.
 * @param input.operatorId - The operator.
 * @param input.data - The account and the reason.
 * @returns The account entered and when the stay ends.
 * @throws {ServiceError} NOT_FOUND for an unknown account and for one they may not enter.
 */
export async function enterAccount(input: {
    readonly c: Context;
    readonly operatorId: string;
    readonly data: AccountAccessEnterInput;
}): Promise<ActingAs> {
    const { c, operatorId, data } = input;
    const now = new Date();
    const access = getAccountAccessService();
    const { subject, grantId } = await access.authorizeEntry({ operatorId, target: data, now });
    const expiresAt = actAsExpiry({ now });
    const { headers, response } = await getAuth().api.actAsEnter({
        headers: c.req.raw.headers,
        body: { operatorId, subjectId: subject.id, expiresAt },
        returnHeaders: true
    });
    await access.openStay({
        sessionId: response.sessionId,
        operatorSessionId: response.operatorSessionId,
        operatorId,
        subjectId: subject.id,
        grantId,
        reason: data.reason,
        now,
        expiresAt
    });
    forwardCookies(c, headers);
    return { name: subject.displayName, email: subject.email, expiresAt };
}

/**
 * Leaves the customer's account and restores the operator's session. It also works after
 * the stay expired or was revoked, when the request is already a guest's.
 *
 * @param input.c - The request; the restored cookies are set on its response.
 * @returns Whether the operator's own session came back.
 */
export async function exitAccount(input: {
    readonly c: Context;
}): Promise<{ readonly restored: boolean }> {
    const { c } = input;
    const { headers, response } = await getAuth().api.actAsExit({
        headers: c.req.raw.headers,
        returnHeaders: true
    });
    if (response.endedSessionId) {
        await getAccountAccessService().exitStay({
            sessionId: response.endedSessionId,
            now: new Date()
        });
    }
    forwardCookies(c, headers);
    return { restored: response.restored };
}

/**
 * Ends the operator's kept session on an ordinary sign-out, when the request carries it.
 *
 * @param input.c - The sign-out request; the cookie is expired on its response.
 */
export async function forgetOperatorSession(input: { readonly c: Context }): Promise<void> {
    const { c } = input;
    if (!hasOperatorCookie(c)) return;
    const { headers } = await getAuth().api.actAsForget({
        headers: c.req.raw.headers,
        returnHeaders: true
    });
    forwardCookies(c, headers);
}
