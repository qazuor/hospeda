/**
 * Better Auth plugin that opens and closes the web session of an operator inside a
 * customer's account (HOS-354 §6.3).
 *
 * The two endpoints are server-only: they have no route and only our own code calls them,
 * after deciding that the operator may enter. They exist as a plugin because cookies are
 * signed and written by Better Auth itself.
 *
 * The `hooks.before` is the second lock on Better Auth's own endpoints. The HTTP guard
 * (`middlewares/act-as-guard.ts`) relies on a lookup that degrades to a guest when it
 * fails, while Better Auth resolves the cookie again on its own.
 *
 * @module lib/auth-act-as-plugin
 */

import { ACT_AS_SESSION_MINUTES } from '@repo/schemas';
import type { BetterAuthPlugin } from 'better-auth';
import {
    APIError,
    createAuthEndpoint,
    createAuthMiddleware,
    getSessionFromCtx
} from 'better-auth/api';
import { deleteSessionCookie, setSessionCookie } from 'better-auth/cookies';
import { z } from 'zod';

/** Suffix of the signed cookie that keeps the operator's own session token. */
export const ACT_AS_OPERATOR_COOKIE = 'act_as_operator';

/** Longer than the stay, so the operator can still come back after it expired. */
const OPERATOR_COOKIE_MAX_AGE = 24 * 60 * 60;

/** Better Auth paths that never act on the account of the session that calls them. */
const SESSION_INDEPENDENT_PATHS: readonly RegExp[] = [
    /^\/get-session$/,
    /^\/sign-out$/,
    /^\/sign-in\//,
    /^\/callback\//,
    /^\/sign-up\//,
    /^\/request-password-reset$/,
    /^\/reset-password(\/|$)/
];

/** Reads who opened a session, or `null` for a person's own session. */
export const operatorOf = (session: object): string | null => {
    const operator: unknown = (session as { readonly impersonatedBy?: unknown }).impersonatedBy;
    return typeof operator === 'string' && operator.length > 0 ? operator : null;
};

/**
 * Builds the plugin. Web instance only.
 *
 * @returns The Better Auth plugin.
 */
export function createActAsPlugin() {
    return {
        id: 'hospeda-act-as',
        endpoints: {
            /** Swaps the caller's own session for one in `subjectId`'s account. */
            actAsEnter: createAuthEndpoint.serverOnly(
                {
                    method: 'POST',
                    requireHeaders: true,
                    body: z.object({
                        operatorId: z.string(),
                        subjectId: z.string(),
                        expiresAt: z.date()
                    })
                },
                async (ctx) => {
                    const { authCookies, internalAdapter, secret } = ctx.context;
                    const { operatorId, subjectId, expiresAt } = ctx.body;
                    const token = await ctx.getSignedCookie(authCookies.sessionToken.name, secret);
                    const own = token ? await internalAdapter.findSession(token) : null;
                    // The cookie being replaced must be the operator's own live session.
                    if (!token || own?.session.userId !== operatorId || operatorOf(own.session)) {
                        throw new APIError('UNAUTHORIZED', { message: 'Authentication required' });
                    }
                    const subject = await internalAdapter.findUserById(subjectId);
                    if (!subject) throw new APIError('NOT_FOUND', { message: 'Account not found' });
                    const session = await internalAdapter.createSession(
                        subjectId,
                        true,
                        // The customer can list their sessions: no operator address or device.
                        { impersonatedBy: operatorId, expiresAt, ipAddress: '', userAgent: '' },
                        true
                    );
                    const notRemembered = await ctx.getSignedCookie(
                        authCookies.dontRememberToken.name,
                        secret
                    );
                    await ctx.setSignedCookie(
                        ctx.context.createAuthCookie(ACT_AS_OPERATOR_COOKIE).name,
                        `${token}:${notRemembered ? '1' : ''}`,
                        secret,
                        { ...authCookies.sessionToken.attributes, maxAge: OPERATOR_COOKIE_MAX_AGE }
                    );
                    await setSessionCookie(ctx, { session, user: subject }, true, {
                        maxAge: ACT_AS_SESSION_MINUTES * 60
                    });
                    return ctx.json({ sessionId: session.id, operatorSessionId: own.session.id });
                }
            ),
            /**
             * Leaves the customer's account and restores the operator's own session when it
             * is still alive. With an ordinary session it only drops the leftover cookie.
             */
            actAsExit: createAuthEndpoint.serverOnly(
                { method: 'POST', requireHeaders: true },
                async (ctx) => {
                    const { authCookies, internalAdapter, secret } = ctx.context;
                    const token = await ctx.getSignedCookie(authCookies.sessionToken.name, secret);
                    const current = token ? await internalAdapter.findSession(token) : null;
                    const operatorId = current ? operatorOf(current.session) : null;
                    const operatorCookie = ctx.context.createAuthCookie(ACT_AS_OPERATOR_COOKIE);
                    const kept = await ctx.getSignedCookie(operatorCookie.name, secret);
                    ctx.setCookie(operatorCookie.name, '', {
                        ...authCookies.sessionToken.attributes,
                        maxAge: 0
                    });
                    if (current && !operatorId) {
                        return ctx.json({ restored: false, endedSessionId: null });
                    }
                    const [ownToken = '', notRemembered = ''] = (kept || '').split(':');
                    const own = ownToken ? await internalAdapter.findSession(ownToken) : null;
                    const restored =
                        own !== null &&
                        own.session.expiresAt > new Date() &&
                        !operatorOf(own.session) &&
                        (operatorId === null || own.session.userId === operatorId);
                    if (restored) await setSessionCookie(ctx, own, notRemembered === '1');
                    else deleteSessionCookie(ctx);
                    return ctx.json({
                        restored,
                        endedSessionId: operatorId ? (current?.session.id ?? null) : null
                    });
                }
            ),
            /**
             * Forgets the operator's kept session and ends it. For an ordinary sign-out:
             * without it the next person at a shared computer could restore it.
             */
            actAsForget: createAuthEndpoint.serverOnly(
                { method: 'POST', requireHeaders: true },
                async (ctx) => {
                    const { authCookies, internalAdapter, secret } = ctx.context;
                    const operatorCookie = ctx.context.createAuthCookie(ACT_AS_OPERATOR_COOKIE);
                    const kept = await ctx.getSignedCookie(operatorCookie.name, secret);
                    const [token = ''] = (kept || '').split(':');
                    if (token) await internalAdapter.deleteSession(token);
                    ctx.setCookie(operatorCookie.name, '', {
                        ...authCookies.sessionToken.attributes,
                        maxAge: 0
                    });
                    return ctx.json({ forgotten: token.length > 0 });
                }
            )
        },
        hooks: {
            before: [
                {
                    matcher: () => true,
                    handler: createAuthMiddleware(async (ctx) => {
                        // A server-side call is checked too when it carries the cookies of a
                        // request. Our server-only endpoints (enter, exit) report no path.
                        if (!ctx.request && (!ctx.headers || ctx.path === '/')) return;
                        if (SESSION_INDEPENDENT_PATHS.some((path) => path.test(ctx.path))) return;
                        const current = await getSessionFromCtx(ctx, { disableCookieCache: true });
                        if (!current || !operatorOf(current.session)) return;
                        throw new APIError('FORBIDDEN', {
                            code: 'ACT_AS_FORBIDDEN',
                            message:
                                'This action is not available while you are in another account.'
                        });
                    })
                }
            ]
        }
    } satisfies BetterAuthPlugin;
}
