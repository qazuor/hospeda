/**
 * @file auth-unclaimed-oauth.ts
 * @description Signing in with an external provider on an account nobody claimed yet sends its
 * claim link (HOS-354 §6.7, HOS-3237).
 *
 * Better Auth refuses to link a provider to a local account with an unverified email
 * (`requireLocalEmailVerified`, on by default) BEFORE any database hook runs, and an unclaimed
 * account is always unverified. That refusal is what keeps the account closed and it stays as
 * it is: this module only reacts to it. The provider's email is known inside the library alone,
 * so it is noted there and read here once the refusal comes out.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { accountAccessGrantModel } from '@repo/db';
import { apiLogger } from '../utils/logger';
import { ACCOUNT_UNCLAIMED_CODE, sendClaimLinkInstead } from './auth-unclaimed-guard';

/** `error` the sign-in page receives when the claim link is in the person's mailbox. */
export const OAUTH_UNCLAIMED_ERROR = 'account_unclaimed';

/** Refusals an unclaimed account ends in: the library's own, and that of our hooks. */
const UNCLAIMED_REFUSALS: ReadonlySet<string> = new Set([
    'account_not_linked',
    ACCOUNT_UNCLAIMED_CODE
]);

/** The email the provider verified during the current request, if any. */
const oauthAttempt = new AsyncLocalStorage<{ verifiedEmail?: string }>();

/**
 * Notes who is signing in. Only an email the provider itself reports as verified counts: it
 * proves the person controls the mailbox.
 *
 * @param input.emailVerified - The provider's own claim; anything but `true` is ignored.
 */
export function noteVerifiedOAuthEmail(input: {
    readonly email: string | null | undefined;
    readonly emailVerified: unknown;
}): void {
    const attempt = oauthAttempt.getStore();
    if (attempt && input.email && input.emailVerified === true) {
        attempt.verifiedEmail = input.email;
    }
}

/** The redirect of a refused sign-in, or `null` for any other response. */
function readRefusal(response: Response): URL | null {
    const location = response.status === 302 ? response.headers.get('Location') : null;
    if (!location || !URL.canParse(location)) return null;
    const url = new URL(location);
    return UNCLAIMED_REFUSALS.has(url.searchParams.get('error') ?? '') ? url : null;
}

/**
 * Runs a Better Auth request and, when it refused a provider on an unclaimed account, sends
 * the claim link and names that outcome in the redirect. Every other response is returned
 * untouched, including the refusal of an account that is not waiting for its customer and the
 * one whose link could not be sent: the page must not announce a mail nobody gets.
 *
 * @param input.dispatch - Runs the Better Auth handler.
 * @returns The response for the browser.
 */
export async function sendClaimLinkOnOAuthRefusal(input: {
    readonly dispatch: () => Promise<Response>;
}): Promise<Response> {
    const attempt: { verifiedEmail?: string } = {};
    const response = await oauthAttempt.run(attempt, input.dispatch);
    const { verifiedEmail } = attempt;
    const refusal = verifiedEmail ? readRefusal(response) : null;
    if (!verifiedEmail || !refusal) return response;
    try {
        const account = await accountAccessGrantModel.findAccountByEmail({ email: verifiedEmail });
        if (!account || !(await sendClaimLinkInstead({ userId: account.id }))) return response;
    } catch (error) {
        apiLogger.error(
            { error: error instanceof Error ? error.message : String(error) },
            '[account-claim] Could not send the claim link after a provider sign-in'
        );
        return response;
    }
    refusal.searchParams.set('error', OAUTH_UNCLAIMED_ERROR);
    refusal.searchParams.delete('error_description');
    const headers = new Headers(response.headers);
    headers.set('Location', refusal.toString());
    return new Response(response.body, { status: response.status, headers });
}
