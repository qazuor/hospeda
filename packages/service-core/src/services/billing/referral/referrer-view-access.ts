/**
 * @file referrer-view-access.ts
 *
 * Who sees the referrer's own view of the program (HOS-3058, HOS-3054 spec
 * §7.5, owner decision D2). The ONE place this rule lives: `getMyReferrals`
 * returns its list only for `ELIGIBLE` and `HISTORY_ONLY`, and
 * `countReferralUpdates` (HOS-3144) counts only for those two, so a pending item
 * can never point at a page that cannot show it (and so cannot clear it).
 *
 * - `DISABLED`: `referral_program.enabled` is false (or the row is missing).
 * - `INELIGIBLE`: no paying title, no running trial, and no `PRINCIPAL`
 *   paused by an open courtesy (the reward month itself, view-only addition).
 * - `HISTORY_ONLY`: a commercial agreement is the only title (HOS-3437, D33):
 *   the past referrals and banked months stay visible, with no code and no link.
 *   Carries the program row.
 * - `ELIGIBLE`: everything else; carries the program row.
 */
import type { ReferralEligibilityReader, ReferralProgramModel } from '@repo/db';
import { isAgreementOnlyReferrer } from './agreement-only-referrer';

/** Persistence the gate reads. */
export interface ReferrerViewAccessDeps {
    readonly referralProgramModel: Pick<ReferralProgramModel, 'getProgram'>;
    readonly eligibilityReader: Pick<
        ReferralEligibilityReader,
        'readFacts' | 'readCourtesyPauseFact'
    >;
}

/** The program values the ready and history-only views need. */
export interface ReferrerViewProgram {
    readonly rewardMonths: number;
    readonly annualCapMonths: number;
}

/** The gate's answer. */
export type ReferrerViewAccess =
    | { readonly status: 'DISABLED' }
    | { readonly status: 'INELIGIBLE' }
    | { readonly status: 'HISTORY_ONLY'; readonly program: ReferrerViewProgram }
    | { readonly status: 'ELIGIBLE'; readonly program: ReferrerViewProgram };

/**
 * Decides which referrer view the user sees.
 *
 * @param input.userId - The authenticated user (already validated)
 * @param input.now - The instant a trial must still be running at
 * @param input.deps - The program and eligibility readers
 * @returns The {@link ReferrerViewAccess}
 */
export async function resolveReferrerViewAccess(input: {
    readonly userId: string;
    readonly now: Date;
    readonly deps: ReferrerViewAccessDeps;
}): Promise<ReferrerViewAccess> {
    const { userId, now, deps } = input;
    const { program } = await deps.referralProgramModel.getProgram();
    if (!program?.enabled) return { status: 'DISABLED' };
    const viewProgram: ReferrerViewProgram = {
        rewardMonths: program.rewardMonths,
        annualCapMonths: program.annualCapMonths
    };
    const facts = await deps.eligibilityReader.readFacts({ userId, now });
    if (!facts.hasPayingSubscription && !facts.hasRunningTrial) {
        const pause = await deps.eligibilityReader.readCourtesyPauseFact({ userId });
        if (isAgreementOnlyReferrer({ ...facts, ...pause })) {
            return { status: 'HISTORY_ONLY', program: viewProgram };
        }
        if (!pause.hasCourtesyPausedSubscription) return { status: 'INELIGIBLE' };
    }
    return { status: 'ELIGIBLE', program: viewProgram };
}
