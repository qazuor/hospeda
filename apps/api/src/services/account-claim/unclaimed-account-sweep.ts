/**
 * Accounts nobody claims (HOS-354 §6.7): a reminder at 30 days and removal at 60.
 *
 * @module services/account-claim/unclaimed-account-sweep
 */

import { accountClaimModel } from '@repo/db';
import { ACCOUNT_CLAIM_REMINDER_DAYS, ACCOUNT_CLAIM_REMOVAL_DAYS } from '@repo/schemas';
import { apiLogger } from '../../utils/logger';
import { removeUnclaimedAccount } from './account-claim.service';
import { notifyClaimOperator } from './account-claim-notices';
import { resendClaimLink } from './client-account.service';

const DAY_MS = 24 * 60 * 60 * 1000;
const BATCH = 200;

/** What a run did, or would do in a dry run. */
export interface UnclaimedAccountSweepResult {
    readonly reminded: number;
    readonly removed: number;
    readonly failed: number;
}

/**
 * Reminds and removes.
 *
 * - The customer is reminded once, and only when they were already told about the account.
 * - The operator who created it is told once, either way.
 * - An account with a live link is not removed: its customer may be about to use it.
 */
export async function sweepUnclaimedAccounts(input: {
    readonly now: Date;
    readonly dryRun: boolean;
    readonly signal?: AbortSignal;
}): Promise<UnclaimedAccountSweepResult> {
    const { now, dryRun, signal } = input;
    const at = (from: Date, days: number) => new Date(from.getTime() + days * DAY_MS);
    const accounts = await accountClaimModel.listUnclaimed({
        provisionedUntil: at(now, -ACCOUNT_CLAIM_REMINDER_DAYS),
        removalDeadline: at(now, -ACCOUNT_CLAIM_REMOVAL_DAYS),
        now,
        limit: BATCH
    });
    let reminded = 0;
    let removed = 0;
    let failed = 0;
    for (const account of accounts) {
        if (signal?.aborted) break;
        const {
            userId,
            provisionedAt,
            provisionedById,
            lastInvitedAt,
            hasLiveInvite,
            hasBindingAgreement
        } = account;
        const remindAt = at(provisionedAt, ACCOUNT_CLAIM_REMINDER_DAYS);
        try {
            if (at(provisionedAt, ACCOUNT_CLAIM_REMOVAL_DAYS) <= now) {
                if (hasLiveInvite) continue;
                if (
                    dryRun ||
                    (await removeUnclaimedAccount({ userId, now, spareLiveInvite: true })).removed
                ) {
                    removed += 1;
                }
                continue;
            }
            // An invite newer than day 30 is the reminder itself, or makes it unnecessary.
            if (lastInvitedAt && lastInvitedAt < remindAt) {
                if (!dryRun) await resendClaimLink({ userId, reminder: true, now });
                reminded += 1;
            }
            // An account with an agreement never expires, so there is no EXPIRING to tell
            // the operator about (HOS-3347, AC-18.6).
            if (provisionedById && !dryRun && !hasBindingAgreement) {
                // The mail queue drops the repeated ones.
                await notifyClaimOperator({
                    operatorId: provisionedById,
                    accountId: userId,
                    kind: 'EXPIRING',
                    listingNames: []
                });
            }
        } catch (error) {
            failed += 1;
            apiLogger.error(
                { userId, error: error instanceof Error ? error.message : String(error) },
                '[account-claim] Could not process an unclaimed account'
            );
        }
    }
    return { reminded, removed, failed };
}
