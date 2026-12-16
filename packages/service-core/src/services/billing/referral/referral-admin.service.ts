import type { Clock } from '@repo/billing-verticals-contract';
import type {
    AdminReferralListQuery,
    ReferralProgram,
    ReferralProgramValues,
    ReferralRewardKind,
    ReferralRewardStatus,
    ReferralStatus,
    ReferralVoidReason
} from '@repo/schemas';
import { ReferralProgramValuesSchema, ServiceErrorCode } from '@repo/schemas';
import { and, desc, eq, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Actor } from '../../../types/index.js';
import { ServiceError } from '../../../types/index.js';
import { isValidRefereePromoCode } from './referee-promo-code-pointer.js';
import {
    assertReferralAdminPermitted,
    referralAdminRejection
} from './referral-admin-authorization.js';
import { isReferralClaimFresh, isReferralRewardStuck } from './referral-reward-claim.js';

/** Statuses a referral can be voided from by an admin (spec §7.6). */
export const REFERRAL_ADMIN_VOIDABLE_STATUSES = ['SIGNED_UP', 'QUALIFYING', 'QUALIFIED'] as const;

/** The reward summary joined to a listed referral. */
export interface ReferralAdminRewardView {
    readonly id: string;
    readonly kind: ReferralRewardKind;
    readonly status: ReferralRewardStatus;
    readonly months: number;
    readonly lastRefusalReason: string | null;
    /**
     * True when the reward is stuck in an in-flight claim the engine could not
     * resolve safely (`STUCK_IN_FLIGHT:`); an operator must settle it by hand.
     */
    readonly needsReview: boolean;
    readonly appliedAt: Date | null;
    readonly voidedAt: Date | null;
}

/** Administrative view of one referral with its reward summary. */
export interface ReferralAdminView {
    readonly id: string;
    readonly referrerUserId: string;
    readonly referrerEmail: string | null;
    readonly refereeUserId: string;
    readonly refereeEmail: string | null;
    readonly code: string;
    readonly status: ReferralStatus;
    readonly firstChargeAt: Date | null;
    readonly qualifiedAt: Date | null;
    readonly rewardedAt: Date | null;
    readonly voidedAt: Date | null;
    readonly voidedReason: ReferralVoidReason | null;
    readonly voidedBy: string | null;
    readonly createdAt: Date;
    readonly reward: ReferralAdminRewardView | null;
}

/**
 * Lists referrals, newest first, with the reward summary of each.
 * @param input.actor - Must hold `BILLING_MANAGE_REFERRALS`.
 * @param input.query - Page, page size and optional status and referrer filters.
 * @returns One page and the total matching rows.
 */
export async function listReferrals(input: {
    readonly actor?: Actor;
    readonly query: AdminReferralListQuery;
}): Promise<{ readonly items: readonly ReferralAdminView[]; readonly total: number }> {
    assertReferralAdminPermitted({ actor: input.actor });
    const { getDb, referrals, referralRewards, users } = await import('@repo/db');
    const referrer = alias(users, 'referrer');
    const referee = alias(users, 'referee');
    const { page, pageSize, status, referrerUserId } = input.query;
    const where = and(
        status ? eq(referrals.status, status) : undefined,
        referrerUserId ? eq(referrals.referrerUserId, referrerUserId) : undefined
    );
    const db = getDb();
    const [totalRow] = await db
        .select({ total: sql<number>`count(*)::int` })
        .from(referrals)
        .where(where);
    const rows = await db
        .select({
            referral: referrals,
            reward: referralRewards,
            referrer: referrer.email,
            referee: referee.email
        })
        .from(referrals)
        .leftJoin(referralRewards, eq(referralRewards.referralId, referrals.id))
        .leftJoin(referrer, eq(referrer.id, referrals.referrerUserId))
        .leftJoin(referee, eq(referee.id, referrals.refereeUserId))
        .where(where)
        .orderBy(desc(referrals.createdAt), referrals.id)
        .limit(pageSize)
        .offset((page - 1) * pageSize);
    return {
        items: rows.map(({ referral, reward, referrer: referrerEmail, referee: refereeEmail }) => ({
            id: referral.id,
            referrerUserId: referral.referrerUserId,
            referrerEmail,
            refereeUserId: referral.refereeUserId,
            refereeEmail,
            code: referral.code,
            status: referral.status as ReferralStatus,
            firstChargeAt: referral.firstChargeAt,
            qualifiedAt: referral.qualifiedAt,
            rewardedAt: referral.rewardedAt,
            voidedAt: referral.voidedAt,
            voidedReason: referral.voidedReason as ReferralVoidReason | null,
            voidedBy: referral.voidedBy,
            createdAt: referral.createdAt,
            reward: reward
                ? {
                      id: reward.id,
                      kind: reward.kind as ReferralRewardKind,
                      status: reward.status as ReferralRewardStatus,
                      months: reward.months,
                      lastRefusalReason: reward.lastRefusalReason,
                      needsReview: isReferralRewardStuck(reward.lastRefusalReason),
                      appliedAt: reward.appliedAt,
                      voidedAt: reward.voidedAt
                  }
                : null
        })),
        total: totalRow?.total ?? 0
    };
}

/**
 * Voids a referral from `SIGNED_UP`, `QUALIFYING` or `QUALIFIED` (voided reason
 * `ADMIN`). A reward still `PENDING_APPLICATION` is voided with it, so the sweep
 * cannot grant it later. A reward already `APPLIED` blocks the void (AC-21), and so
 * does a reward whose in-flight claim is fresh (`REFERRAL_REWARD_IN_FLIGHT`): a sweep
 * may be mid-call to the provider.
 *
 * Lock order is the contract every writer of these rows must follow, HOS-3060's
 * reward sweep included: `referral` first, `referral_reward` second. The referral
 * is locked `FOR NO KEY UPDATE` because only non-key columns change, which lets
 * concurrent inserts of the reward (a `FOR KEY SHARE` on the referral through its
 * FK) proceed. Voiding a reward alone locks only the reward, so no cycle exists.
 * @param input.actor - Must hold `BILLING_MANAGE_REFERRALS`.
 * @param input.referralId - The referral to void.
 * @param ports.clock - Injected clock.
 */
export async function voidReferral(
    input: { readonly actor?: Actor; readonly referralId: string },
    ports: { readonly clock: Clock }
): Promise<{
    readonly referralId: string;
    readonly voidedAt: Date;
    readonly voidedBy: string;
    readonly rewardVoided: boolean;
}> {
    const actor = assertReferralAdminPermitted({ actor: input.actor });
    const { getDb, referrals, referralRewards } = await import('@repo/db');
    return getDb().transaction(async (tx) => {
        const [referral] = await tx
            .select()
            .from(referrals)
            .where(eq(referrals.id, input.referralId))
            .limit(1)
            .for('no key update');
        if (!referral) {
            throw referralAdminRejection({
                reason: 'REFERRAL_NOT_FOUND',
                message: 'Referral not found'
            });
        }
        if (!(REFERRAL_ADMIN_VOIDABLE_STATUSES as readonly string[]).includes(referral.status)) {
            throw referralAdminRejection({
                reason: 'REFERRAL_NOT_VOIDABLE',
                message: 'Referral cannot be voided from its current status'
            });
        }
        const [reward] = await tx
            .select()
            .from(referralRewards)
            .where(eq(referralRewards.referralId, referral.id))
            .limit(1)
            .for('update');
        if (reward?.status === 'APPLIED') {
            throw referralAdminRejection({
                reason: 'REFERRAL_NOT_VOIDABLE',
                message: 'Referral has an applied reward and cannot be voided'
            });
        }
        const voidedAt = ports.clock.now();
        let rewardVoided = false;
        if (reward?.status === 'PENDING_APPLICATION') {
            if (
                isReferralClaimFresh({
                    lastRefusalReason: reward.lastRefusalReason,
                    lastAttemptAt: reward.lastAttemptAt,
                    now: voidedAt
                })
            ) {
                throw referralAdminRejection({
                    reason: 'REFERRAL_REWARD_IN_FLIGHT',
                    message: 'The reward is being applied right now and cannot be voided'
                });
            }
            await tx
                .update(referralRewards)
                .set({ status: 'VOIDED', voidedAt, voidedBy: actor.id, updatedAt: voidedAt })
                .where(eq(referralRewards.id, reward.id));
            rewardVoided = true;
        }
        await tx
            .update(referrals)
            .set({
                status: 'VOIDED',
                voidedAt,
                voidedReason: 'ADMIN',
                voidedBy: actor.id,
                updatedAt: voidedAt
            })
            .where(eq(referrals.id, referral.id));
        return { referralId: referral.id, voidedAt, voidedBy: actor.id, rewardVoided };
    });
}

/**
 * Voids a reward that is still `PENDING_APPLICATION`. Any other status, an
 * `APPLIED` reward above all (AC-21), is refused, and so is a reward with a fresh
 * in-flight claim (`REFERRAL_REWARD_IN_FLIGHT`).
 * @param input.actor - Must hold `BILLING_MANAGE_REFERRALS`.
 * @param input.rewardId - The reward to void.
 * @param ports.clock - Injected clock.
 */
export async function voidReferralReward(
    input: { readonly actor?: Actor; readonly rewardId: string },
    ports: { readonly clock: Clock }
): Promise<{
    readonly rewardId: string;
    readonly referralId: string;
    readonly voidedAt: Date;
    readonly voidedBy: string;
}> {
    const actor = assertReferralAdminPermitted({ actor: input.actor });
    const { getDb, referralRewards } = await import('@repo/db');
    return getDb().transaction(async (tx) => {
        const [reward] = await tx
            .select()
            .from(referralRewards)
            .where(eq(referralRewards.id, input.rewardId))
            .limit(1)
            .for('update');
        if (!reward) {
            throw referralAdminRejection({
                reason: 'REFERRAL_REWARD_NOT_FOUND',
                message: 'Referral reward not found'
            });
        }
        if (reward.status !== 'PENDING_APPLICATION') {
            throw referralAdminRejection({
                reason: 'REFERRAL_REWARD_NOT_VOIDABLE',
                message: 'Only a reward pending application can be voided'
            });
        }
        const voidedAt = ports.clock.now();
        if (
            isReferralClaimFresh({
                lastRefusalReason: reward.lastRefusalReason,
                lastAttemptAt: reward.lastAttemptAt,
                now: voidedAt
            })
        ) {
            throw referralAdminRejection({
                reason: 'REFERRAL_REWARD_IN_FLIGHT',
                message: 'The reward is being applied right now and cannot be voided'
            });
        }
        await tx
            .update(referralRewards)
            .set({ status: 'VOIDED', voidedAt, voidedBy: actor.id, updatedAt: voidedAt })
            .where(eq(referralRewards.id, reward.id));
        return { rewardId: reward.id, referralId: reward.referralId, voidedAt, voidedBy: actor.id };
    });
}

function toProgram(row: {
    readonly id: number;
    readonly rewardMonths: number;
    readonly holdDays: number;
    readonly annualCapMonths: number;
    readonly cookieDays: number;
    readonly enabled: boolean;
    readonly refereePromoCodeId: string | null;
    readonly updatedAt: Date;
    readonly updatedBy: string | null;
}): ReferralProgram {
    return {
        id: 1,
        rewardMonths: row.rewardMonths,
        holdDays: row.holdDays,
        annualCapMonths: row.annualCapMonths,
        cookieDays: row.cookieDays,
        enabled: row.enabled,
        refereePromoCodeId: row.refereePromoCodeId,
        updatedAt: row.updatedAt,
        updatedBy: row.updatedBy
    };
}

/**
 * Reads the singleton program row.
 * @param input.actor - Must hold `BILLING_MANAGE_REFERRALS`.
 * @throws ServiceError INTERNAL_ERROR when the seeded row is missing (a data fault).
 */
export async function getReferralProgram(input: {
    readonly actor?: Actor;
}): Promise<ReferralProgram> {
    assertReferralAdminPermitted({ actor: input.actor });
    const { getDb, referralPrograms } = await import('@repo/db');
    const [row] = await getDb()
        .select()
        .from(referralPrograms)
        .where(eq(referralPrograms.id, 1))
        .limit(1);
    if (!row) {
        throw new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            'The referral program row is missing'
        );
    }
    return toProgram(row);
}

/**
 * Updates the program values under a row lock and records the editor. Missing keys
 * keep their stored value; the merged result is validated by
 * `ReferralProgramValuesSchema`.
 * @param input.actor - Must hold `BILLING_MANAGE_REFERRALS`.
 * @param input.values - The values to change.
 * @param input.expectedUpdatedAt - The `updatedAt` the editor loaded. It is compared
 *   with the value read under the lock (the `set_updated_at` trigger owns the column),
 *   so a write based on a stale read is refused with `REFERRAL_PROGRAM_STALE`.
 * @param ports.clock - Injected clock.
 */
export async function updateReferralProgram(
    input: {
        readonly actor?: Actor;
        readonly values: Partial<ReferralProgramValues>;
        readonly expectedUpdatedAt: Date;
    },
    ports: { readonly clock: Clock }
): Promise<ReferralProgram> {
    const actor = assertReferralAdminPermitted({ actor: input.actor });
    const { getDb, referralPrograms } = await import('@repo/db');
    return getDb().transaction(async (tx) => {
        const [row] = await tx
            .select()
            .from(referralPrograms)
            .where(eq(referralPrograms.id, 1))
            .limit(1)
            .for('update');
        if (!row) {
            throw new ServiceError(
                ServiceErrorCode.INTERNAL_ERROR,
                'The referral program row is missing'
            );
        }
        if (row.updatedAt.getTime() !== input.expectedUpdatedAt.getTime()) {
            throw referralAdminRejection({
                reason: 'REFERRAL_PROGRAM_STALE',
                message: 'The referral program changed since it was loaded'
            });
        }
        const merged = ReferralProgramValuesSchema.safeParse({
            rewardMonths: row.rewardMonths,
            holdDays: row.holdDays,
            annualCapMonths: row.annualCapMonths,
            cookieDays: row.cookieDays,
            enabled: row.enabled,
            refereePromoCodeId: row.refereePromoCodeId,
            ...input.values
        });
        if (!merged.success) {
            throw referralAdminRejection({
                reason: 'INVALID_REFERRAL_PROGRAM_INPUT',
                message: 'Referral program values are invalid'
            });
        }
        const values: ReferralProgramValues = merged.data;
        // HOS-3104: the referee discount points only at an open REFERRAL_REFEREE code.
        if (
            values.refereePromoCodeId !== row.refereePromoCodeId &&
            !(await isValidRefereePromoCode({ tx, promoCodeId: values.refereePromoCodeId }))
        ) {
            throw referralAdminRejection({
                reason: 'INVALID_REFERRAL_PROGRAM_INPUT',
                message: 'The referee discount must be an open REFERRAL_REFEREE promo code'
            });
        }
        const [updated] = await tx
            .update(referralPrograms)
            .set({ ...values, updatedAt: ports.clock.now(), updatedBy: actor.id })
            .where(eq(referralPrograms.id, 1))
            .returning();
        if (!updated) {
            throw new ServiceError(
                ServiceErrorCode.INTERNAL_ERROR,
                'The referral program update returned no row'
            );
        }
        return toProgram(updated);
    });
}
