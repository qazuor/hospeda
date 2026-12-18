/**
 * @file referral-updates.ts
 *
 * In-app referral updates for the referrer (HOS-3144): which of their referrals
 * changed since they last opened Mi cuenta > Referidos. Feeds the
 * `referral_updates` pending item and the «nuevo» badge of each row.
 *
 * ## What counts as a change
 *
 * The owner asked for the referrer to hear about the events the emails
 * announce: the referee signs up, the referee's first payment, and the reward
 * being applied or banked. Each status move the row shows maps to a STATE
 * timestamp written once, when it happens:
 *
 * | Event | Column |
 * |---|---|
 * | signup (`SIGNED_UP`) | `referral.created_at` |
 * | first payment (`QUALIFYING`) | `referral.first_charge_at` |
 * | hold passed (`QUALIFIED`) | `referral.qualified_at` |
 * | rewarded (`REWARDED`, also over the cap) | `referral.rewarded_at` |
 * | reward banked (`PENDING_APPLICATION`) | `referral_reward.created_at` |
 * | reward applied (`APPLIED`) | `referral_reward.applied_at` |
 *
 * `updated_at` is NOT used: the qualification sweep bumps it as a work cursor
 * (`referral-sweep-work.ts`) and the reward retry bumps it on every failed
 * attempt, so it moves without anything the referrer would call news.
 *
 * A `VOIDED` referral never counts (a void is not news the owner asked to
 * push), and the reward row of a reward that grants nothing (`OVER_CAP`,
 * `VOIDED`) adds no timestamp of its own.
 *
 * Known limit: `first_charge_at` is the payment's credited instant, so a charge
 * credited before the marker but recorded after it (a late webhook) is not
 * reported as new. The email still goes out.
 */
import {
    type ReferralModel,
    type ReferralSeenStore,
    referralModel,
    referralSeenStore
} from '@repo/db';
import { ServiceErrorCode } from '@repo/schemas';
import { z } from 'zod';
import { ServiceError } from '../../../types';

/** Reward statuses whose creation is news: banked now, or banked and later applied. */
const NEWSWORTHY_REWARD_STATUSES: ReadonlySet<string> = new Set(['PENDING_APPLICATION', 'APPLIED']);

/** The state timestamps of one referral and its reward. */
export interface ReferralChangeFacts {
    readonly status: string;
    readonly createdAt: Date;
    readonly firstChargeAt: Date | null;
    readonly qualifiedAt: Date | null;
    readonly rewardedAt: Date | null;
    readonly rewardStatus: string | null;
    readonly rewardCreatedAt: Date | null;
    readonly rewardAppliedAt: Date | null;
}

/**
 * The instant of the latest newsworthy event of one referral.
 *
 * @param input.referral - The referral's state timestamps
 * @returns `lastChangeAt`, or `null` for a `VOIDED` referral
 */
export function referralLastChangeAt(input: { readonly referral: ReferralChangeFacts }): {
    readonly lastChangeAt: Date | null;
} {
    const { referral } = input;
    if (referral.status === 'VOIDED') return { lastChangeAt: null };
    const rewardIsNews =
        referral.rewardStatus !== null && NEWSWORTHY_REWARD_STATUSES.has(referral.rewardStatus);
    const candidates: readonly (Date | null)[] = [
        referral.createdAt,
        referral.firstChargeAt,
        referral.qualifiedAt,
        referral.rewardedAt,
        rewardIsNews ? referral.rewardCreatedAt : null,
        rewardIsNews ? referral.rewardAppliedAt : null
    ];
    let latest: Date | null = null;
    for (const candidate of candidates) {
        if (candidate && (!latest || candidate.getTime() > latest.getTime())) latest = candidate;
    }
    return { lastChangeAt: latest };
}

/**
 * Whether a referral changed after the marker. With no marker (the page was
 * never opened) every non-voided referral is new.
 *
 * @param input.referral - The referral's state timestamps
 * @param input.seenAt - The marker, or `null`
 * @returns `isNew`
 */
export function isReferralUpdatedSince(input: {
    readonly referral: ReferralChangeFacts;
    readonly seenAt: Date | null;
}): { readonly isNew: boolean } {
    const { lastChangeAt } = referralLastChangeAt({ referral: input.referral });
    if (!lastChangeAt) return { isNew: false };
    return { isNew: !input.seenAt || lastChangeAt.getTime() > input.seenAt.getTime() };
}

/** Persistence the functions below use; injectable for tests. */
export interface ReferralUpdatesDeps {
    readonly referralModel: Pick<ReferralModel, 'listForReferrer'>;
    readonly seenStore: Pick<ReferralSeenStore, 'readSeenAt' | 'writeSeenAt'>;
}

/** Built per call so importing service-core never touches the `@repo/db` instances. */
function defaultDeps(): ReferralUpdatesDeps {
    return { referralModel, seenStore: referralSeenStore };
}

const UserIdSchema = z.uuid();

/**
 * Counts the referrer's referrals that changed since they last opened the
 * referrals page. A user who referred nobody answers 0.
 *
 * @param input.userId - The authenticated user
 * @param input.deps - Optional injected dependencies (tests)
 * @returns `count`
 * @throws {ServiceError} `VALIDATION_ERROR` for a malformed user id
 */
export async function countReferralUpdates(input: {
    readonly userId: string;
    readonly deps?: ReferralUpdatesDeps;
}): Promise<{ readonly count: number }> {
    const deps = input.deps ?? defaultDeps();
    const parsed = UserIdSchema.safeParse(input.userId);
    if (!parsed.success) {
        throw new ServiceError(ServiceErrorCode.VALIDATION_ERROR, 'Invalid user id');
    }
    const { rows } = await deps.referralModel.listForReferrer({ referrerUserId: parsed.data });
    if (rows.length === 0) return { count: 0 };
    const { seenAt } = await deps.seenStore.readSeenAt({ userId: parsed.data });
    const count = rows.filter(
        (row) => isReferralUpdatedSince({ referral: row, seenAt }).isNew
    ).length;
    return { count };
}

/**
 * Moves the referrer's marker to `now`: everything up to this instant is seen.
 *
 * @param input.userId - The authenticated user
 * @param input.now - The new marker value
 * @param input.deps - Optional injected dependencies (tests)
 * @returns `seenAt`
 * @throws {ServiceError} `VALIDATION_ERROR` for a malformed user id;
 *   `NOT_FOUND` when no live user row was written
 */
export async function markReferralsSeen(input: {
    readonly userId: string;
    readonly now: Date;
    readonly deps?: ReferralUpdatesDeps;
}): Promise<{ readonly seenAt: Date }> {
    const deps = input.deps ?? defaultDeps();
    const parsed = UserIdSchema.safeParse(input.userId);
    if (!parsed.success) {
        throw new ServiceError(ServiceErrorCode.VALIDATION_ERROR, 'Invalid user id');
    }
    const { updated } = await deps.seenStore.writeSeenAt({
        userId: parsed.data,
        seenAt: input.now
    });
    if (!updated) {
        throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'User not found');
    }
    return { seenAt: input.now };
}
