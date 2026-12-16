/**
 * Enqueues the `referral.progress` mails (HOS-3103) from the referral steps
 * that cross each milestone: the signup attribution, the first-charge
 * qualification (and its sweep repair) and the reward engine's over-cap record.
 *
 * Never blocks the write it rides on: {@link enqueueReferralProgressMailIsolated}
 * runs the enqueue in its own savepoint (or, given the root client, in its own
 * transaction). On failure only that savepoint is rolled back and the error is
 * logged, so a lost mail never fails a payment, a signup or a sweep.
 *
 * Exactly once per (referral, kind): the dedup key is
 * {@link buildReferralProgressDedupKey}, so a replay converges on the first row.
 *
 * @module referral-progress-mail
 */
import type { DrizzleClient } from '@repo/db';
import { emailOutboxModel, eq, getDb, partnerApplicationModel, users } from '@repo/db';
import { createLogger } from '@repo/logger';
import { maskFirstName } from './mask-first-name';
import { runIsolatedReferralStep } from './referral-isolation';
import {
    buildReferralProgressDedupKey,
    REFERRAL_PROGRESS_TEMPLATE,
    type ReferralProgressKind,
    type ReferralProgressPayload
} from './referral-progress-notice';
import { ANONYMOUS_REFEREE } from './referral-reward-mail';
import { readReferralProgram } from './referral-reward-store';

const logger = createLogger('referral-progress-mail');

/** What happened to the mail. */
export type ReferralProgressMailOutcome = 'ENQUEUED' | 'ALREADY_ENQUEUED' | 'NO_RECIPIENT';

/** The referral a progress mail is about. */
export interface ReferralProgressMailInput {
    readonly referralId: string;
    readonly referrerUserId: string;
    /** Named only by the masked first name, never by email. */
    readonly refereeUserId: string;
    readonly kind: ReferralProgressKind;
}

/**
 * The program value the step's copy needs, read from `referral_program` (never
 * from code, G7): the hold for `FIRST_PAYMENT`, the cap for `CAP_REACHED`.
 */
async function readProgramDetail(input: {
    readonly tx: DrizzleClient;
    readonly kind: ReferralProgressKind;
}): Promise<Pick<ReferralProgressPayload, 'holdDays' | 'annualCapMonths'>> {
    if (input.kind === 'SIGNED_UP') return {};
    const program = await readReferralProgram({ tx: input.tx });
    return input.kind === 'FIRST_PAYMENT'
        ? { holdDays: program.holdDays }
        : { annualCapMonths: program.annualCapMonths };
}

/**
 * Enqueues one progress mail in the caller's transaction. Throws on a database
 * error; callers that must not fail use {@link enqueueReferralProgressMailIsolated}.
 *
 * @param input.tx - The transaction (or savepoint) the mail commits with
 * @returns The mail outcome
 */
export async function enqueueReferralProgressMail(
    input: ReferralProgressMailInput & { readonly tx: DrizzleClient }
): Promise<{ readonly outcome: ReferralProgressMailOutcome }> {
    const { tx } = input;
    const [referrer] = await tx
        .select({ email: users.email })
        .from(users)
        .where(eq(users.id, input.referrerUserId))
        .limit(1);
    if (!referrer?.email) {
        logger.warn(
            { referralId: input.referralId, kind: input.kind },
            'No referrer email for the referral progress mail'
        );
        return { outcome: 'NO_RECIPIENT' };
    }
    const [referee] = await tx
        .select({ firstName: users.firstName })
        .from(users)
        .where(eq(users.id, input.refereeUserId))
        .limit(1);
    const locale = await partnerApplicationModel.readAccountLocaleByEmail({
        tx,
        email: referrer.email
    });
    const { displayName } = maskFirstName({ firstName: referee?.firstName });
    const payload: ReferralProgressPayload = {
        referralId: input.referralId,
        locale,
        kind: input.kind,
        refereeDisplayName: displayName ?? ANONYMOUS_REFEREE[locale],
        ...(await readProgramDetail({ tx, kind: input.kind }))
    };
    const result = await emailOutboxModel.enqueue(
        {
            recipientUserId: input.referrerUserId,
            recipientEmail: referrer.email,
            template: REFERRAL_PROGRESS_TEMPLATE,
            payload: { ...payload },
            dedupKey: buildReferralProgressDedupKey({
                referrerUserId: input.referrerUserId,
                referralId: input.referralId,
                kind: input.kind
            })
        },
        tx
    );
    return { outcome: result.enqueued ? 'ENQUEUED' : 'ALREADY_ENQUEUED' };
}

/**
 * Enqueues one progress mail so that its failure never reaches the caller:
 * in a savepoint of `db` when it is a transaction, in a transaction of its own
 * when it is the root client (the signup has no surrounding transaction).
 *
 * @param input.db - The caller's transaction, or the root client (default)
 * @returns `{ ok }`: whether the enqueue committed (or will commit with the caller)
 */
export async function enqueueReferralProgressMailIsolated(
    input: ReferralProgressMailInput & { readonly db?: DrizzleClient }
): Promise<{ readonly ok: boolean }> {
    const { db, ...mail } = input;
    return runIsolatedReferralStep({
        db: db ?? getDb(),
        step: 'PROGRESS_MAIL',
        context: { referralId: mail.referralId, kind: mail.kind },
        run: (savepoint) => enqueueReferralProgressMail({ ...mail, tx: savepoint })
    });
}
