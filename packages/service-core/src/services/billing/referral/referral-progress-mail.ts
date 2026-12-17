/**
 * Enqueues the `referral.progress` mails (HOS-3103) from the referral steps
 * that cross each milestone: the signup attribution, the first-charge
 * qualification (and its sweep repair), the reward engine's over-cap record
 * and a reward application banked for a durable reason.
 *
 * Never blocks the write it rides on: {@link enqueueReferralProgressMailIsolated}
 * runs the enqueue in its own savepoint (or, given the root client, in its own
 * transaction). On failure only that savepoint is rolled back and the error is
 * logged, so a lost mail never fails a payment, a signup or a sweep.
 *
 * Exactly once per (referral, kind): the dedup key is
 * {@link buildReferralProgressDedupKey}, so a replay converges on the first row.
 *
 * Abuse limits (HOS-3103 security review): the referee's name is printed only
 * through {@link resolveRefereeMailName}, and a referrer receives at most
 * {@link REFERRAL_SIGNUP_MAIL_DAILY_LIMIT} `SIGNED_UP` mails per rolling 24
 * hours, so mass signups through one link cannot flood them. Over the limit the
 * mail is skipped; the attribution itself is untouched.
 *
 * @module referral-progress-mail
 */
import type { DrizzleClient } from '@repo/db';
import {
    and,
    count,
    emailOutbox,
    emailOutboxModel,
    eq,
    getDb,
    partnerApplicationModel,
    sql,
    users
} from '@repo/db';
import { createLogger } from '@repo/logger';
import { resolveRefereeMailName } from './mask-first-name';
import { runIsolatedReferralStep } from './referral-isolation';
import {
    buildReferralProgressDedupKey,
    REFERRAL_PROGRESS_TEMPLATE,
    type ReferralProgressKind,
    type ReferralProgressPayload,
    toPlainBankReason
} from './referral-progress-notice';
import { readReferralProgram } from './referral-reward-store';

const logger = createLogger('referral-progress-mail');

/**
 * The most `SIGNED_UP` mails one referrer receives per rolling 24 hours. An
 * anti-abuse bound, not a commercial value (G7): it only limits mail volume.
 */
export const REFERRAL_SIGNUP_MAIL_DAILY_LIMIT = 5 as const;

/** What happened to the mail. */
export type ReferralProgressMailOutcome =
    | 'ENQUEUED'
    | 'ALREADY_ENQUEUED'
    | 'NO_RECIPIENT'
    | 'RATE_LIMITED';

/** The referral a progress mail is about. */
export interface ReferralProgressMailInput {
    readonly referralId: string;
    readonly referrerUserId: string;
    /** Named only by the masked first name, never by email. */
    readonly refereeUserId: string;
    readonly kind: ReferralProgressKind;
    /** For `MONTH_BANKED`: the raw bank reason and the banked months. */
    readonly banked?: { readonly reason: string; readonly months: number };
}

/**
 * Whether the referrer already got {@link REFERRAL_SIGNUP_MAIL_DAILY_LIMIT}
 * `SIGNED_UP` mails in the last 24 hours, counted from the outbox. A
 * per-referrer advisory lock serializes concurrent signups, so the count and
 * the insert cannot interleave past the limit.
 */
async function signupMailLimitReached(input: {
    readonly tx: DrizzleClient;
    readonly referrerUserId: string;
}): Promise<boolean> {
    const { tx, referrerUserId } = input;
    await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${`referral-signup-mail:${referrerUserId}`}, 0))`
    );
    const [row] = await tx
        .select({ sent: count() })
        .from(emailOutbox)
        .where(
            and(
                eq(emailOutbox.recipientUserId, referrerUserId),
                eq(emailOutbox.template, REFERRAL_PROGRESS_TEMPLATE),
                sql`${emailOutbox.payload}->>'kind' = 'SIGNED_UP'`,
                sql`${emailOutbox.createdAt} > now() - interval '24 hours'`
            )
        );
    return (row?.sent ?? 0) >= REFERRAL_SIGNUP_MAIL_DAILY_LIMIT;
}

/**
 * The facts the step's copy needs: the program values read from
 * `referral_program` (never from code, G7), the hold for `FIRST_PAYMENT` and the
 * cap for `CAP_REACHED`; the banked months and the plain-words reason for
 * `MONTH_BANKED`.
 */
async function readStepDetail(
    input: ReferralProgressMailInput & { readonly tx: DrizzleClient }
): Promise<
    Pick<ReferralProgressPayload, 'holdDays' | 'annualCapMonths' | 'months' | 'bankReason'>
> {
    if (input.kind === 'SIGNED_UP') return {};
    if (input.kind === 'MONTH_BANKED') {
        if (!input.banked) throw new Error('A MONTH_BANKED mail needs its bank reason');
        return {
            months: input.banked.months,
            bankReason: toPlainBankReason(input.banked.reason)
        };
    }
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
    if (
        input.kind === 'SIGNED_UP' &&
        (await signupMailLimitReached({ tx, referrerUserId: input.referrerUserId }))
    ) {
        logger.info(
            { referralId: input.referralId, referrerUserId: input.referrerUserId },
            'Referral signup mail skipped: daily limit per referrer reached'
        );
        return { outcome: 'RATE_LIMITED' };
    }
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
    const { name } = resolveRefereeMailName({ firstName: referee?.firstName, locale });
    const payload: ReferralProgressPayload = {
        referralId: input.referralId,
        locale,
        kind: input.kind,
        refereeDisplayName: name,
        ...(await readStepDetail(input))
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
