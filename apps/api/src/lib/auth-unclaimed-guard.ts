/**
 * @file auth-unclaimed-guard.ts
 * @description An account an operator created opens only through its claim link (HOS-354 §6.7,
 * AC-29). Every other proof of the mailbox (a password reset, a sign-up, a verification,
 * Google) sends that link instead, so no account ends up open without its customer having
 * accepted the terms.
 */

import { accountClaimModel } from '@repo/db';
import { APIError } from 'better-auth/api';
import { apiLogger } from '../utils/logger';

/** `code` of a sign-in refused because the account waits for its customer. */
export const ACCOUNT_UNCLAIMED_CODE = 'ACCOUNT_UNCLAIMED';

const refusal = () =>
    new APIError('FORBIDDEN', {
        code: ACCOUNT_UNCLAIMED_CODE,
        message: 'This account has not been claimed yet. Use the link sent to its email.'
    });

/**
 * Sends the claim link when the account waits for its customer.
 *
 * @param input.userId - The account somebody named.
 * @returns Whether it waits, so the caller must not send its own mail.
 * @throws When the account cannot be read.
 */
export async function sendClaimLinkInstead(input: { readonly userId: string }): Promise<boolean> {
    if (!(await accountClaimModel.isUnclaimed(input))) return false;
    // Lazy: the service graph must not load with the auth instance.
    const { resendClaimLink } = await import('../services/account-claim/client-account.service');
    return resendClaimLink(input);
}

/**
 * Refuses to open a session on an unclaimed account. The stay of an operator is not a
 * session of the customer and does not go through here.
 *
 * @throws {APIError} FORBIDDEN (`ACCOUNT_UNCLAIMED`).
 */
export async function assertAccountClaimed(input: { readonly userId: string }): Promise<void> {
    if (await accountClaimModel.isUnclaimed(input)) {
        apiLogger.warn({ userId: input.userId }, '[account-claim] Refused a session');
        throw refusal();
    }
}

/**
 * Completes a claim that was interrupted before publishing, on the next sign-in. It never
 * throws: a listing left in draft must not stop its owner from entering.
 */
export async function resumeInterruptedClaim(input: { readonly userId: string }): Promise<void> {
    try {
        if (!(await accountClaimModel.hasPendingPublication(input))) return;
        const { resumeClaimPublication } = await import(
            '../services/account-claim/account-claim-publication'
        );
        await resumeClaimPublication(input);
    } catch (error) {
        apiLogger.error(
            {
                userId: input.userId,
                error: error instanceof Error ? error.message : String(error)
            },
            '[account-claim] Could not check for an interrupted claim'
        );
    }
}

/**
 * `account.create.before` hook: an unclaimed account gets no password nor external provider
 * until it is claimed. The claim itself writes the credential on its own.
 *
 * @param account - The credential about to be stored.
 * @throws {APIError} FORBIDDEN (`ACCOUNT_UNCLAIMED`), after sending the claim link.
 */
export async function accountCreateBefore(account: { readonly userId: string }): Promise<void> {
    if (await sendClaimLinkInstead({ userId: account.userId })) throw refusal();
}
