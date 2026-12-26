/**
 * The referral reward engine (HOS-3060, spec §7.4), run by the
 * `referral-qualification-sweep` cron. One sweep runs four passes, each item in
 * its own transaction so one failure never blocks the rest:
 *
 * 1. **Repair qualifications** lost by the HOS-3057 savepoint isolation: a
 *    `SIGNED_UP` referral whose referee already has a credited PRINCIPAL charge
 *    is qualified (or voided `PRIOR_SUBSCRIBER`) exactly as P1 would have done.
 * 2. **Hold** of every `QUALIFYING` referral: first the void repair (a refund or
 *    chargeback of the first charge inside the hold voids it through
 *    `voidReferralForPayment`, the same code the billing paths run), then the
 *    hold itself (D4): a second credited charge, or `first_charge_at +
 *    hold_days` elapsed → `QUALIFIED`.
 * 3. **Reward** every `QUALIFIED` referral with no reward: D2 eligibility
 *    re-checked, cap (D4), reward row created and referral `REWARDED`, then the
 *    first application attempt.
 * 4. **Retry** every `PENDING_APPLICATION` reward (banked months, `LOST_RACE`).
 *
 * Every pass stamps the rows it looked at, no-ops included, and the lists rotate
 * least-recently-evaluated first (`referral-sweep-work`), so rows that never
 * resolve cannot starve fresh ones. The sweep stops starting new items once
 * `shouldStop` answers true (the cron's signal or deadline) and reports the
 * partial counts.
 *
 * The reward is automatic: an explicit exception to DEC-GRANT-002 (spec D3),
 * recorded in `01-decisiones-vigentes.md`. `grantedBy` is `SYSTEM_USER_ID`.
 *
 * @module referral-reward-engine
 */
import type { DrizzleClient, SelectReferral } from '@repo/db';
import { and, eq, getDb, referralEligibilityReader, referralRewards, referrals } from '@repo/db';
import { createLogger } from '@repo/logger';
import type { ReferralStatus, ReferralVoidReason } from '@repo/schemas';
import { z } from 'zod';
import { readChargebackRegisteredAt } from '../reconciliation/chargeback/chargeback-registered-at.js';
import { decideReferralQualification } from './referral-decisions';
import {
    type ReferralFirstCharge,
    readReferralFirstCharge,
    toReferralFirstChargeColumns
} from './referral-first-charge';
import { enqueueReferralProgressMailIsolated } from './referral-progress-mail';
import {
    applyPendingReferralReward,
    type ReferralRewardPorts
} from './referral-reward-application';
import type { ApplyReferralRewardResult } from './referral-reward-confirm';
import { decideReferralHold, decideReferralReward } from './referral-reward-decisions';
import {
    assertSystemUserExists,
    lockReferralById,
    lockReferrerCap,
    lockRewardOfReferral,
    readFirstExecutedRefundAt,
    readMonthsInCapWindow,
    readRefereeFirstCharge,
    readReferralProgram,
    readUserActive
} from './referral-reward-store';
import { listReferralWork, stampReferralEvaluated } from './referral-sweep-work';
import { readHasSecondCharge, voidReferralForPayment } from './referral-void.service';

const logger = createLogger('referral-reward-engine');

/** Default batch per pass; the next hourly run continues where this one stopped. */
export const REFERRAL_SWEEP_DEFAULT_LIMIT = 200 as const;

const sweepInputSchema = z.object({ limit: z.number().int().positive().max(5000) });

/** Counts of one sweep, logged by the cron. */
export interface ReferralSweepSummary {
    readonly qualificationsRepaired: number;
    readonly voidedPriorSubscriber: number;
    readonly voidedByRepair: number;
    readonly qualified: number;
    readonly waiting: number;
    readonly rewardsCreated: number;
    readonly overCap: number;
    readonly ineligible: number;
    readonly programDisabled: number;
    readonly applied: number;
    readonly banked: number;
    readonly skipped: number;
    readonly failed: number;
    /** Whether the sweep stopped early on the cron's signal or deadline. */
    readonly stoppedEarly: boolean;
}

type Counter = { -readonly [K in keyof ReferralSweepSummary]: ReferralSweepSummary[K] };

function emptySummary(): Counter {
    return {
        qualificationsRepaired: 0,
        voidedPriorSubscriber: 0,
        voidedByRepair: 0,
        qualified: 0,
        waiting: 0,
        rewardsCreated: 0,
        overCap: 0,
        ineligible: 0,
        programDisabled: 0,
        applied: 0,
        banked: 0,
        skipped: 0,
        failed: 0,
        stoppedEarly: false
    };
}

/** Enqueues a progress mail (HOS-3103) in a savepoint of the pass's transaction; never throws. */
async function progressMail(input: {
    readonly tx: DrizzleClient;
    readonly referral: SelectReferral;
    readonly kind: 'FIRST_PAYMENT' | 'CAP_REACHED';
}): Promise<void> {
    await enqueueReferralProgressMailIsolated({
        db: input.tx,
        referralId: input.referral.id,
        referrerUserId: input.referral.referrerUserId,
        refereeUserId: input.referral.refereeUserId,
        kind: input.kind
    });
}

/** Result of repairing one `SIGNED_UP` referral. */
export type RepairQualificationResult = 'QUALIFIED' | 'VOIDED_PRIOR_SUBSCRIBER' | 'NONE';

/**
 * Pass 1 for one referral: re-runs P1's qualification decision from the
 * ledger, under the referral lock, conditional on `status = 'SIGNED_UP'`.
 *
 * @param input.referralId - The `SIGNED_UP` referral (`first_charge_at` is written as the credit instant)
 * @param input.now - The sweep's clock (stamps a no-op evaluation)
 * @returns What the repair did
 */
export async function repairReferralQualification(input: {
    readonly referralId: string;
    readonly now: Date;
}): Promise<RepairQualificationResult> {
    return getDb().transaction(async (tx) => {
        const referral = await lockReferralById({ tx, referralId: input.referralId });
        if (referral?.status !== 'SIGNED_UP') return 'NONE';
        const stamp = () =>
            stampReferralEvaluated({
                tx,
                referralId: referral.id,
                status: 'SIGNED_UP',
                now: input.now
            });
        const first = await readRefereeFirstCharge({
            tx,
            refereeUserId: referral.refereeUserId,
            since: referral.createdAt
        });
        if (!first) {
            await stamp();
            return 'NONE';
        }
        const charge: ReferralFirstCharge = { source: 'PAYMENT', id: first.paymentId };
        const decision = decideReferralQualification({
            isFirstCharge: first.isFirstCharge,
            charge,
            referral: {
                status: referral.status as ReferralStatus,
                firstCharge: readReferralFirstCharge(referral)
            },
            hadPriorSubscription: first.hadPriorSubscription
        });
        if (decision.action === 'NONE') {
            await stamp();
            return 'NONE';
        }
        const voided = decision.action === 'VOID_PRIOR_SUBSCRIBER';
        await tx
            .update(referrals)
            .set({
                status: voided ? 'VOIDED' : 'QUALIFYING',
                ...toReferralFirstChargeColumns(charge),
                firstChargeAt: first.creditedAt,
                ...(voided
                    ? {
                          voidedAt: first.creditedAt,
                          voidedReason: 'PRIOR_SUBSCRIBER' satisfies ReferralVoidReason,
                          voidedBy: null
                      }
                    : {}),
                updatedAt: first.creditedAt
            })
            .where(and(eq(referrals.id, referral.id), eq(referrals.status, 'SIGNED_UP')));
        logger.warn(
            { referralId: referral.id, paymentId: first.paymentId, action: decision.action },
            'Referral qualification repaired by the sweep (the credit-time step was lost)'
        );
        if (!voided) await progressMail({ tx, referral, kind: 'FIRST_PAYMENT' });
        return voided ? 'VOIDED_PRIOR_SUBSCRIBER' : 'QUALIFIED';
    });
}

/** Result of the hold pass for one referral. */
export type ReferralHoldResult = 'QUALIFIED' | 'VOIDED' | 'WAITING' | 'NONE';

/**
 * Pass 2 for one referral: void repair, then the hold (D4).
 *
 * @param input.referralId - The `QUALIFYING` referral
 * @param input.now - The sweep's clock
 * @returns What the pass did
 */
export async function processReferralHold(input: {
    readonly referralId: string;
    readonly now: Date;
}): Promise<ReferralHoldResult> {
    const { now } = input;
    return getDb().transaction(async (tx) => {
        const referral = await lockReferralById({ tx, referralId: input.referralId });
        if (referral?.status !== 'QUALIFYING') return 'NONE';
        const paymentId = referral.firstChargePaymentId;
        if (paymentId && (await repairVoid({ tx, paymentId, now }))) return 'VOIDED';
        const { holdDays } = await readReferralProgram({ tx });
        const { hasSecondCharge } =
            paymentId && referral.firstChargeAt
                ? await readHasSecondCharge({
                      tx,
                      refereeUserId: referral.refereeUserId,
                      firstChargePaymentId: paymentId,
                      firstChargeAt: referral.firstChargeAt
                  })
                : { hasSecondCharge: false };
        const decision = decideReferralHold({
            firstChargeAt: referral.firstChargeAt,
            holdDays,
            hasSecondCharge,
            now
        });
        if (decision.action === 'MISSING_FIRST_CHARGE' || decision.action === 'WAIT') {
            await stampReferralEvaluated({
                tx,
                referralId: referral.id,
                status: 'QUALIFYING',
                now
            });
            if (decision.action === 'WAIT') return 'WAITING';
            logger.error({ referralId: referral.id }, 'QUALIFYING referral has no first charge');
            return 'NONE';
        }
        await tx
            .update(referrals)
            .set({ status: 'QUALIFIED', qualifiedAt: now, updatedAt: now })
            .where(and(eq(referrals.id, referral.id), eq(referrals.status, 'QUALIFYING')));
        logger.info({ referralId: referral.id, via: decision.via }, 'Referral qualified');
        return 'QUALIFIED';
    });
}

/**
 * Re-runs the void the refund or chargeback path may have lost, judged at the
 * event time exactly as those paths do. Returns whether it voided.
 */
async function repairVoid(input: {
    readonly tx: DrizzleClient;
    readonly paymentId: string;
    readonly now: Date;
}): Promise<boolean> {
    const { tx, paymentId, now } = input;
    const refundAt = await readFirstExecutedRefundAt({ tx, paymentId });
    const { registeredAt } = await readChargebackRegisteredAt({ tx, paymentId });
    const events = [
        ...(refundAt ? [{ reason: 'REFUNDED' as const, eventAt: refundAt }] : []),
        ...(registeredAt ? [{ reason: 'CHARGEBACK' as const, eventAt: registeredAt }] : [])
    ].sort((a, b) => a.eventAt.getTime() - b.eventAt.getTime());
    for (const event of events) {
        const result = await voidReferralForPayment({ tx, paymentId, ...event, at: now });
        if (result.decision.action === 'VOID') {
            logger.warn(
                { referralId: result.referralId, paymentId, reason: event.reason },
                'Referral void repaired by the sweep (the billing-time step was lost)'
            );
            return true;
        }
    }
    return false;
}

/** Result of creating the reward of one `QUALIFIED` referral. */
export type CreateReferralRewardResult =
    | { readonly outcome: 'CREATED'; readonly rewardId: string }
    | { readonly outcome: 'OVER_CAP'; readonly rewardId: string }
    | { readonly outcome: 'INELIGIBLE'; readonly reason: string }
    | { readonly outcome: 'PROGRAM_DISABLED' }
    | { readonly outcome: 'NONE' };

/**
 * Pass 3 for one referral: under the referral lock and the referrer's cap
 * lock, re-check D2 (paying or in trial, through `ReferralEligibilityReader`)
 * and "not deleted nor banned", apply the cap, write the reward and move the
 * referral to `REWARDED`. The reward starts `BANKED_MONTH` /
 * `PENDING_APPLICATION`; the application attempt runs after the commit.
 *
 * @param input.referralId - The `QUALIFIED` referral
 * @param input.now - The sweep's clock; also the reward's `created_at`, which the cap window reads
 * @returns What the pass did
 */
export async function createReferralReward(input: {
    readonly referralId: string;
    readonly now: Date;
}): Promise<CreateReferralRewardResult> {
    const { now } = input;
    return getDb().transaction(async (tx): Promise<CreateReferralRewardResult> => {
        const referral = await lockReferralById({ tx, referralId: input.referralId });
        if (referral?.status !== 'QUALIFIED') return { outcome: 'NONE' };
        if (await lockRewardOfReferral({ tx, referralId: referral.id })) return { outcome: 'NONE' };
        const program = await readReferralProgram({ tx });
        const stamp = () =>
            stampReferralEvaluated({ tx, referralId: referral.id, status: 'QUALIFIED', now });
        if (!program.enabled) {
            await stamp();
            return { outcome: 'PROGRAM_DISABLED' };
        }
        await lockReferrerCap({ tx, referrerUserId: referral.referrerUserId });
        const active = await readUserActive({ tx, userId: referral.referrerUserId, now });
        const facts = await referralEligibilityReader.readFacts({
            userId: referral.referrerUserId,
            now,
            tx
        });
        const monthsInWindow = await readMonthsInCapWindow({
            tx,
            referrerUserId: referral.referrerUserId,
            now
        });
        const decision = decideReferralReward({
            referrer: { active, ...facts },
            monthsInWindow,
            rewardMonths: program.rewardMonths,
            annualCapMonths: program.annualCapMonths
        });
        if (decision.action === 'HOLD_INELIGIBLE') {
            await stamp();
            logger.info(
                { referralId: referral.id, reason: decision.reason },
                'Referral not rewarded yet: referrer not eligible; re-evaluated on the next run'
            );
            return { outcome: 'INELIGIBLE', reason: decision.reason };
        }
        const overCap = decision.action === 'OVER_CAP';
        const [reward] = await tx
            .insert(referralRewards)
            .values({
                referralId: referral.id,
                referrerUserId: referral.referrerUserId,
                kind: 'BANKED_MONTH',
                status: overCap ? 'OVER_CAP' : 'PENDING_APPLICATION',
                months: program.rewardMonths,
                createdAt: now,
                updatedAt: now
            })
            .returning({ id: referralRewards.id });
        if (!reward) throw new Error('Referral reward insert returned no row');
        await tx
            .update(referrals)
            .set({ status: 'REWARDED', rewardedAt: now, updatedAt: now })
            .where(and(eq(referrals.id, referral.id), eq(referrals.status, 'QUALIFIED')));
        if (overCap) await progressMail({ tx, referral, kind: 'CAP_REACHED' });
        logger.info(
            { referralId: referral.id, rewardId: reward.id, overCap, monthsInWindow },
            overCap ? 'Referral reward recorded over the annual cap' : 'Referral reward created'
        );
        return overCap
            ? { outcome: 'OVER_CAP', rewardId: reward.id }
            : { outcome: 'CREATED', rewardId: reward.id };
    });
}

function countApplication(summary: Counter, result: ApplyReferralRewardResult): void {
    if (result.outcome === 'APPLIED') summary.applied += 1;
    else if (result.outcome === 'BANKED') summary.banked += 1;
    else summary.skipped += 1;
}

async function guarded(
    summary: Counter,
    context: Readonly<Record<string, string>>,
    run: () => Promise<void>
): Promise<void> {
    try {
        await run();
    } catch (error) {
        summary.failed += 1;
        logger.error(
            {
                ...context,
                errorName: error instanceof Error ? error.name : typeof error,
                errorMessage: error instanceof Error ? error.message : String(error)
            },
            'Referral sweep item failed; the next run retries it'
        );
    }
}

/**
 * Runs the four passes once. Idempotent and safe to run concurrently with
 * itself: every write is conditional on the status re-read under the referral
 * lock, the reward is unique per referral, and an application attempt is
 * claimed before any provider call.
 *
 * @param input.limit - Rows per pass
 * @param input.shouldStop - Asked before every item; `true` stops the sweep (signal or deadline)
 * @param ports - Clock, payment provider, trial extension, coverage notices
 * @returns The sweep's counts
 */
export async function sweepReferrals(
    input: { readonly limit?: number; readonly shouldStop?: () => boolean },
    ports: ReferralRewardPorts
): Promise<ReferralSweepSummary> {
    const { limit } = sweepInputSchema.parse({
        limit: input.limit ?? REFERRAL_SWEEP_DEFAULT_LIMIT
    });
    const summary = emptySummary();
    const stop = (): boolean => {
        if (summary.stoppedEarly) return true;
        if (!input.shouldStop?.()) return false;
        summary.stoppedEarly = true;
        logger.warn({ ...summary }, 'Referral sweep stopping early (signal or deadline)');
        return true;
    };
    await assertSystemUserExists({ tx: getDb() });
    const work = await listReferralWork({ tx: getDb(), limit, now: ports.clock.now() });

    for (const referralId of work.signedUpWithCharge) {
        if (stop()) break;
        await guarded(summary, { pass: 'repair', referralId }, async () => {
            const result = await repairReferralQualification({
                referralId,
                now: ports.clock.now()
            });
            if (result === 'QUALIFIED') summary.qualificationsRepaired += 1;
            if (result === 'VOIDED_PRIOR_SUBSCRIBER') summary.voidedPriorSubscriber += 1;
        });
    }

    const qualifying = [...new Set([...work.qualifying, ...work.signedUpWithCharge])];
    for (const referralId of qualifying) {
        if (stop()) break;
        await guarded(summary, { pass: 'hold', referralId }, async () => {
            const result = await processReferralHold({ referralId, now: ports.clock.now() });
            if (result === 'QUALIFIED') summary.qualified += 1;
            if (result === 'VOIDED') summary.voidedByRepair += 1;
            if (result === 'WAITING') summary.waiting += 1;
        });
    }

    const { qualifiedWithoutReward } = stop()
        ? { qualifiedWithoutReward: [] }
        : await listReferralWork({ tx: getDb(), limit, now: ports.clock.now() });
    const attempted = new Set<string>();
    for (const referralId of qualifiedWithoutReward) {
        if (stop()) break;
        await guarded(summary, { pass: 'reward', referralId }, async () => {
            const created = await createReferralReward({ referralId, now: ports.clock.now() });
            if (created.outcome === 'OVER_CAP') summary.overCap += 1;
            if (created.outcome === 'INELIGIBLE') summary.ineligible += 1;
            if (created.outcome === 'PROGRAM_DISABLED') summary.programDisabled += 1;
            if (created.outcome !== 'CREATED') return;
            summary.rewardsCreated += 1;
            attempted.add(referralId);
            countApplication(summary, await applyPendingReferralReward({ referralId }, ports));
        });
    }

    for (const referralId of work.pendingRewards) {
        if (attempted.has(referralId)) continue;
        if (stop()) break;
        await guarded(summary, { pass: 'retry', referralId }, async () => {
            countApplication(summary, await applyPendingReferralReward({ referralId }, ports));
        });
    }
    logger.info({ ...summary }, 'Referral sweep finished');
    return summary;
}
