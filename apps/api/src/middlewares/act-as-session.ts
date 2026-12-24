/**
 * Re-checks, on every request, a session an operator holds inside a customer's account
 * (HOS-354 §6.3). The cookie and Better Auth's cookie cache are never enough: the stay, the
 * access and both people's permissions are read from the database.
 *
 * @module middlewares/act-as-session
 */

import { WEB_AUTH_BASE_PATH } from '@repo/config';
import type { Context } from 'hono';
import { getAuth } from '../lib/auth';
import { operatorOf } from '../lib/auth-act-as-plugin';
import type { ActAsContext } from '../types/act-as';
import { apiLogger } from '../utils/logger';

/** Verdict of {@link resolveActAsSession}. */
export type ActAsSessionVerdict =
    /** An ordinary session. */
    | { readonly kind: 'OWN' }
    /** A live stay. */
    | { readonly kind: 'ACTIVE'; readonly actAs: ActAsContext }
    /** The stay is over: the session must not be used, and its cookies can go. */
    | { readonly kind: 'OVER' }
    /** It could not be checked: the session must not be used on this request. */
    | { readonly kind: 'UNREADABLE' };

/**
 * Classifies the session of a request.
 *
 * @param input.session - The session Better Auth resolved.
 * @returns The verdict. It never throws: what cannot be checked is refused.
 */
export async function resolveActAsSession(input: {
    readonly session: { readonly id: string; readonly userId: string };
}): Promise<ActAsSessionVerdict> {
    const { session } = input;
    const operatorId = operatorOf(session);
    if (!operatorId) return { kind: 'OWN' };
    try {
        // Lazy: the service graph must not load with the auth middleware.
        const { getAccountAccessService } = await import(
            '../services/account-access/account-access'
        );
        const verdict = await getAccountAccessService().checkStay({
            sessionId: session.id,
            operatorId,
            subjectId: session.userId,
            now: new Date()
        });
        if (!verdict.valid) {
            apiLogger.info(
                { operatorId, subjectId: session.userId, why: verdict.why },
                '[act-as] Stay is over'
            );
            return { kind: 'OVER' };
        }
        return {
            kind: 'ACTIVE',
            actAs: {
                accessSessionId: verdict.stay.id,
                operatorId,
                subjectId: session.userId,
                expiresAt: verdict.stay.expiresAt,
                unclaimed: verdict.unclaimed
            }
        };
    } catch (error) {
        apiLogger.error(
            { operatorId, error: error instanceof Error ? error.message : String(error) },
            '[act-as] Could not check a stay; refusing the session'
        );
        return { kind: 'UNREADABLE' };
    }
}

/**
 * Expires the session cookies of a stay that is over. The operator's own cookie stays.
 * It never throws: the response is already built, and the session is refused either way.
 */
export async function clearStaySessionCookies(input: { readonly c: Context }): Promise<void> {
    try {
        await expireSessionCookies(input);
    } catch (error) {
        apiLogger.warn(
            { error: error instanceof Error ? error.message : String(error) },
            '[act-as] Could not expire the cookies of a finished stay'
        );
    }
}

async function expireSessionCookies(input: { readonly c: Context }): Promise<void> {
    const { c } = input;
    const { authCookies } = await getAuth().$context;
    const sent = (c.req.header('cookie') ?? '')
        .split(';')
        .map((pair) => pair.split('=')[0]?.trim() ?? '');
    const { domain, secure } = authCookies.sessionToken.attributes;
    const suffix = `; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${domain ? `; Domain=${domain}` : ''}${secure ? '; Secure' : ''}`;
    const names = [
        authCookies.sessionToken.name,
        authCookies.sessionData.name,
        authCookies.dontRememberToken.name
    ];
    const alreadySet = new Set(
        c.res.headers.getSetCookie().map((cookie) => cookie.split('=')[0]?.trim())
    );
    for (const name of sent) {
        // A chunked cookie is `<name>.<n>`. A cookie this response sets (a sign-in) wins.
        if (!names.some((known) => name === known || name.startsWith(`${known}.`))) continue;
        if (!alreadySet.has(name)) c.header('Set-Cookie', `${name}=${suffix}`, { append: true });
    }
}

/** Whether the request asks Better Auth who is signed in. */
export const isGetSessionPath = (path: string): boolean =>
    path.replace(/\/+$/, '') === `${WEB_AUTH_BASE_PATH}/get-session`;
