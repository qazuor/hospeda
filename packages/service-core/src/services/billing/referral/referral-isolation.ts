import type { DrizzleClient } from '@repo/db';
import { createLogger } from '@repo/logger';

const logger = createLogger('referral-isolation');

/** The billing writes a referral step can ride on. */
export type ReferralStepName =
    | 'QUALIFY_ON_CREDIT'
    | 'VOID_ON_REFUND'
    | 'VOID_ON_CHARGEBACK'
    | 'PROGRESS_MAIL';

/** What the log says when a step other than a progress mail fails. */
const REPAIRED_BY_SWEEP =
    'Referral step failed; the billing write continues and the HOS-3060 sweep reconciliation repairs the referral';

/** What the log says when a progress mail (HOS-3103) fails: nothing repairs it, and nothing needs to. */
const MAIL_DROPPED =
    'Referral progress mail failed; the write it rides on continues and the mail is not sent';

/**
 * Runs one referral step so that its failure never blocks or rolls back the
 * billing write it rides on (HOS-3057, review H1).
 *
 * With a transaction handle the step runs in a SAVEPOINT: on success it commits
 * atomically with the caller; on failure only the savepoint is rolled back, the
 * caller's transaction stays usable, and the error is logged, not rethrown.
 * With the root client the step gets its own transaction.
 *
 * A progress mail (HOS-3103) rides the same isolation, nested in the step's
 * own savepoint, so a failed enqueue never undoes the referral write either.
 *
 * A step lost this way is repaired by the referral reconciliation step of the
 * HOS-3060 `referral-qualification-sweep` (it re-derives QUALIFYING / VOIDED
 * from the referee's credited, refunded and charged-back payments). That step
 * is not built here.
 *
 * @param input.db - The caller's transaction, or the root client
 * @param input.step - Which step, for the log
 * @param input.context - Ids for the log (payment, refund)
 * @param input.run - The step, given the savepoint or the new transaction
 * @returns `{ ok }`: whether the step committed (or will commit with the caller)
 */
export async function runIsolatedReferralStep(input: {
    readonly db: DrizzleClient;
    readonly step: ReferralStepName;
    readonly context: Readonly<Record<string, string>>;
    readonly run: (tx: DrizzleClient) => Promise<unknown>;
}): Promise<{ readonly ok: boolean }> {
    try {
        await input.db.transaction(async (tx) => {
            await input.run(tx);
        });
        return { ok: true };
    } catch (error) {
        logger.error(
            {
                step: input.step,
                ...input.context,
                errorName: error instanceof Error ? error.name : typeof error,
                errorMessage: error instanceof Error ? error.message : String(error)
            },
            input.step === 'PROGRESS_MAIL' ? MAIL_DROPPED : REPAIRED_BY_SWEEP
        );
        return { ok: false };
    }
}
