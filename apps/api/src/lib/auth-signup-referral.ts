/**
 * @file auth-signup-referral.ts
 * @description Referral attribution at signup (HOS-3056, HOS-3054 spec §7.2,
 * AC-5..AC-7), run from the Better Auth `databaseHooks.user.create.after` hook
 * in `auth-user-hooks.ts`.
 *
 * The hook fires once per new user, for the email signup (`/sign-up/email`)
 * and for the OAuth callback (`/callback/:id`) alike, so attributing here
 * covers both. Better Auth rejects unknown body fields, which is why the code
 * travels in the `hospeda_ref` cookie rather than in the signup body.
 *
 * Non-blocking by contract (AC-7): every failure is logged and swallowed; a
 * signup never fails because of a referral.
 */

import { createLogger } from '@repo/logger';
import { attributeReferral, type ReferralAttributionOutcome } from '@repo/service-core';
import { NO_VISITOR_HEADER } from '../utils/visitor-context';
import type { SignupContextLike } from './auth-signup-analytics';
import {
    buildReferralCookieAttributes,
    getReferralCookieName,
    type ReferralCookieAttributes,
    readReferralCookie
} from './referral-cookie';

const logger = createLogger('auth-signup-referral');

/**
 * The Better Auth endpoint context as this helper needs it: the request
 * headers (via {@link SignupContextLike}) plus better-call's `setCookie`, used
 * to clear the cookie once it has served its purpose.
 */
export interface ReferralSignupContextLike extends SignupContextLike {
    readonly setCookie?: (
        name: string,
        value: string,
        options?: ReferralCookieAttributes
    ) => string | undefined;
}

/** Why attribution did not even reach the service. */
export type ReferralSignupSkipReason = 'NO_COOKIE' | 'NOT_VISITOR' | 'FAILED';

/**
 * Attributes the new user to a referrer when the request carries a
 * `hospeda_ref` cookie.
 *
 * Skipped (nothing recorded) when the user was created by staff rather than by
 * the visitor: an `/admin/*` endpoint or a request carrying the
 * `x-hospeda-no-visitor` marker (`signup-as-host`). Those requests forward the
 * STAFF member's cookies, and a stale `hospeda_ref` in their browser must not
 * credit someone for an account they did not bring.
 *
 * After `ATTRIBUTED` the cookie is cleared through the endpoint context when it
 * offers `setCookie`; if it does not, the cookie is left to expire, which is
 * harmless (any later signup from that browser answers `ALREADY_ATTRIBUTED` or
 * attributes a different, genuinely new user, which is the link's purpose).
 *
 * @param input.userId - The user that was just created
 * @param input.context - The Better Auth endpoint context of the hook
 * @returns The service outcome, or why it was skipped. Never throws.
 */
export async function attributeSignupReferral(input: {
    readonly userId: string;
    readonly context: ReferralSignupContextLike | null | undefined;
}): Promise<{
    readonly outcome: ReferralAttributionOutcome | null;
    readonly skipped: ReferralSignupSkipReason | null;
}> {
    try {
        const headers = input.context?.headers ?? input.context?.request?.headers ?? null;
        if (input.context?.path?.startsWith('/admin/') || headers?.get?.(NO_VISITOR_HEADER)) {
            return { outcome: null, skipped: 'NOT_VISITOR' };
        }

        const { value } = readReferralCookie({ headers });
        if (!value) {
            return { outcome: null, skipped: 'NO_COOKIE' };
        }

        const { outcome } = await attributeReferral({ refereeUserId: input.userId, code: value });
        logger.info({ userId: input.userId, outcome }, 'Referral attribution at signup');

        if (outcome === 'ATTRIBUTED') {
            clearReferralCookie({ context: input.context });
        }
        return { outcome, skipped: null };
    } catch (error) {
        logger.error(
            {
                userId: input.userId,
                error: error instanceof Error ? error.message : String(error)
            },
            'Referral attribution failed at signup (non-blocking)'
        );
        return { outcome: null, skipped: 'FAILED' };
    }
}

/**
 * Expires the referral cookie on the hook's response, when the context can.
 * Same domain and path as when it was set, or the browser keeps the original.
 *
 * @param input.context - The Better Auth endpoint context of the hook
 */
function clearReferralCookie(input: {
    readonly context: ReferralSignupContextLike | null | undefined;
}): void {
    const setCookieFn = input.context?.setCookie;
    if (typeof setCookieFn !== 'function') {
        return;
    }
    try {
        setCookieFn.call(
            input.context,
            getReferralCookieName().name,
            '',
            buildReferralCookieAttributes({ maxAgeDays: 0 })
        );
    } catch (error) {
        logger.warn(
            { error: error instanceof Error ? error.message : String(error) },
            'Could not clear the referral cookie after attribution (harmless)'
        );
    }
}
