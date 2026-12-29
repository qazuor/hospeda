/**
 * @file my-referrals.service.ts
 *
 * The referrer's own view of the referral program (HOS-3058, HOS-3054 spec
 * §7.5, AC-18, AC-19).
 *
 * Who may refer (owner decision D2): a user with a paying title (a `PRINCIPAL`
 * subscription in a title-emitting state) or a running trial, in any vertical,
 * while `referral_program.enabled`. An ineligible user gets `eligible: false`
 * (plus `enabled`, so a client can tell a disabled program from an ineligible
 * user, HOS-3101) and nothing else: no code is ever minted for them.
 *
 * A user whose ONLY title is a commercial agreement (HOS-3437, D33) gets
 * `eligible: false` with `reason: 'AGREEMENT_ONLY'` plus their past referrals
 * and month totals, without `code` or `link`: no code is minted for them either.
 *
 * One addition applies to this view only: a referrer whose `PRINCIPAL` is
 * `PAUSED` by an open courtesy (the referral reward month itself) stays
 * eligible here, so the `referral.reward-earned` email's CTA does not land on
 * "not eligible" for the whole free month. The reward engine keeps the plain D2
 * facts (spec §7.4).
 *
 * Every program value (reward months, annual cap) is read from the
 * `referral_program` row, never from code (G7, owner decision D4).
 */
import {
    type ReferralEligibilityReader,
    type ReferralModel,
    type ReferralProgramModel,
    type ReferralSeenStore,
    referralEligibilityReader,
    referralModel,
    referralProgramModel,
    referralSeenStore
} from '@repo/db';
import {
    type MyReferralItem,
    type MyReferralsResponse,
    type MyReferralsSummary,
    ReferralRewardKindSchema,
    ReferralRewardStatusSchema,
    ReferralStatusSchema,
    ServiceErrorCode
} from '@repo/schemas';
import { z } from 'zod';
import { ServiceError } from '../../../types';
import { maskFirstName } from './mask-first-name';
import { getOrCreateReferralCode } from './referral-attribution.service';
import { isReferralUpdatedSince } from './referral-updates';
import { resolveReferrerViewAccess } from './referrer-view-access';

/** Length of the rolling cap window, in days (spec §7.4: "the last 365 days"). */
export const REFERRAL_CAP_WINDOW_DAYS = 365 as const;

const DAY_MS = 86_400_000;

/** Reward statuses that never count toward the annual cap. */
const OUTSIDE_CAP_STATUSES: ReadonlySet<string> = new Set(['VOIDED', 'OVER_CAP']);

/** One reward, as the summary needs it. */
export interface MyReferralRewardFacts {
    readonly status: string;
    readonly months: number;
    readonly createdAt: Date;
}

/** Persistence the function uses; injectable for tests. */
export interface MyReferralsDeps {
    readonly referralProgramModel: Pick<ReferralProgramModel, 'getProgram'>;
    readonly referralModel: Pick<ReferralModel, 'listForReferrer'>;
    readonly eligibilityReader: Pick<
        ReferralEligibilityReader,
        'readFacts' | 'readCourtesyPauseFact'
    >;
    readonly getOrCreateCode: (input: { readonly userId: string }) => Promise<{
        readonly code: string;
    }>;
    /** The «referrals last seen» marker, read (never written) to flag new rows (HOS-3144). */
    readonly seenStore: Pick<ReferralSeenStore, 'readSeenAt'>;
}

/** Built per call so importing service-core never touches the `@repo/db` instances. */
function defaultDeps(): MyReferralsDeps {
    return {
        referralProgramModel,
        referralModel,
        eligibilityReader: referralEligibilityReader,
        getOrCreateCode: getOrCreateReferralCode,
        seenStore: referralSeenStore
    };
}

const InputSchema = z.object({
    userId: z.uuid(),
    siteUrl: z.url(),
    now: z.date()
});

/**
 * Sums the reward months into the referrer's summary.
 *
 * - `monthsApplied`: months of `APPLIED` rewards.
 * - `monthsBanked`: months of `PENDING_APPLICATION` rewards.
 * - `capRemainingMonths`: the annual cap minus the months of rewards created in
 *   the last {@link REFERRAL_CAP_WINDOW_DAYS} days, `VOIDED` and `OVER_CAP`
 *   excluded; never below zero.
 *
 * @param input.rewards - The referrer's rewards
 * @param input.annualCapMonths - `referral_program.annual_cap_months`
 * @param input.now - The end of the rolling window
 * @returns The {@link MyReferralsSummary}
 */
export function summarizeReferralRewards(input: {
    readonly rewards: readonly MyReferralRewardFacts[];
    readonly annualCapMonths: number;
    readonly now: Date;
}): MyReferralsSummary {
    const windowStart = input.now.getTime() - REFERRAL_CAP_WINDOW_DAYS * DAY_MS;
    let monthsApplied = 0;
    let monthsBanked = 0;
    let monthsInWindow = 0;
    for (const reward of input.rewards) {
        if (reward.status === 'APPLIED') monthsApplied += reward.months;
        if (reward.status === 'PENDING_APPLICATION') monthsBanked += reward.months;
        if (!OUTSIDE_CAP_STATUSES.has(reward.status) && reward.createdAt.getTime() > windowStart) {
            monthsInWindow += reward.months;
        }
    }
    return {
        monthsApplied,
        monthsBanked,
        capRemainingMonths: Math.max(0, input.annualCapMonths - monthsInWindow)
    };
}

/** `/`, trimmed from the end of the site origin without a regex (CodeQL polynomial-redos). */
const SLASH_CHAR_CODE = 47;

/**
 * Builds the shareable referral link: `${siteUrl}/r/<CODE>/` (HOS-3056).
 *
 * @param input.siteUrl - The public site origin (a trailing slash is tolerated)
 * @param input.code - The referrer's code
 * @returns The `link`
 */
export function buildReferralLink(input: { readonly siteUrl: string; readonly code: string }): {
    readonly link: string;
} {
    let end = input.siteUrl.length;
    while (end > 0 && input.siteUrl.charCodeAt(end - 1) === SLASH_CHAR_CODE) {
        end -= 1;
    }
    return { link: `${input.siteUrl.slice(0, end)}/r/${input.code}/` };
}

/**
 * Reads the referrer's view of the program.
 *
 * Reads the program and the eligibility facts first; only an eligible user
 * reaches {@link getOrCreateReferralCode}. An agreement-only user gets the same
 * referrals and summary, without a code or a link (AC-13.9).
 *
 * @param input.userId - The authenticated, non-guest user
 * @param input.siteUrl - The public site origin the link points at
 * @param input.now - The instant eligibility and the cap window are measured at
 * @param input.deps - Optional injected dependencies (tests)
 * @returns The {@link MyReferralsResponse}
 * @throws {ServiceError} `VALIDATION_ERROR` for a malformed input
 */
export async function getMyReferrals(input: {
    readonly userId: string;
    readonly siteUrl: string;
    readonly now: Date;
    readonly deps?: MyReferralsDeps;
}): Promise<MyReferralsResponse> {
    const deps = input.deps ?? defaultDeps();
    const parsed = InputSchema.safeParse({
        userId: input.userId,
        siteUrl: input.siteUrl,
        now: input.now
    });
    if (!parsed.success) {
        throw new ServiceError(ServiceErrorCode.VALIDATION_ERROR, 'Invalid referrals input');
    }
    const { userId, siteUrl, now } = parsed.data;

    const access = await resolveReferrerViewAccess({ userId, now, deps });
    if (access.status === 'DISABLED') return { eligible: false, enabled: false };
    if (access.status === 'INELIGIBLE') return { eligible: false, enabled: true };
    const { program } = access;

    // An agreement-only referrer keeps the history, but no code is minted for them.
    const share = access.status === 'ELIGIBLE' ? await deps.getOrCreateCode({ userId }) : null;
    const { rows } = await deps.referralModel.listForReferrer({ referrerUserId: userId });
    // Read only: the page island moves the marker afterwards (POST .../me/seen
    // with this answer's `readAt`), so this answer still flags what changed
    // since the PREVIOUS visit, and nothing after `now` is ever marked seen.
    const { seenAt } = await deps.seenStore.readSeenAt({ userId });

    const referrals: MyReferralItem[] = rows.map((row) => ({
        id: row.id,
        status: ReferralStatusSchema.parse(row.status),
        createdAt: row.createdAt.toISOString(),
        qualifiedAt: row.qualifiedAt?.toISOString() ?? null,
        rewardKind: row.rewardKind ? ReferralRewardKindSchema.parse(row.rewardKind) : null,
        rewardStatus: row.rewardStatus ? ReferralRewardStatusSchema.parse(row.rewardStatus) : null,
        refereeDisplayName: maskFirstName({ firstName: row.refereeFirstName }).displayName,
        isNew: isReferralUpdatedSince({ referral: row, seenAt }).isNew
    }));
    const rewards: MyReferralRewardFacts[] = rows.flatMap((row) =>
        row.rewardStatus !== null && row.rewardMonths !== null && row.rewardCreatedAt !== null
            ? [
                  {
                      status: row.rewardStatus,
                      months: row.rewardMonths,
                      createdAt: row.rewardCreatedAt
                  }
              ]
            : []
    );

    const history = {
        program: {
            rewardMonths: program.rewardMonths,
            annualCapMonths: program.annualCapMonths
        },
        readAt: now.toISOString(),
        referrals,
        summary: summarizeReferralRewards({
            rewards,
            annualCapMonths: program.annualCapMonths,
            now
        })
    };
    if (!share) {
        return { eligible: false, enabled: true, reason: 'AGREEMENT_ONLY', ...history };
    }
    return {
        eligible: true,
        enabled: true,
        code: share.code,
        link: buildReferralLink({ siteUrl, code: share.code }).link,
        ...history
    };
}
