/**
 * Target selection and stale-claim reads of the referral reward engine
 * (HOS-3060). Both run inside the reservation transaction, under the referral
 * and reward locks; the decisions themselves are the pure functions of
 * `referral-reward-decisions`.
 *
 * @module referral-reward-resume
 */
import { type DrizzleClient, referralEligibilityReader } from '@repo/db';
import { preflightTemporaryCourtesy } from '../subscription/temporary-courtesy-preflight.js';
import { isAgreementOnlyReferrer } from './agreement-only-referrer';
import type { ReferralRewardClaim } from './referral-reward-claim';
import {
    pickReferralRewardTarget,
    type ReferralCourtesyCandidate,
    type ReferralRewardTarget,
    resolveStaleCourtesyClaim
} from './referral-reward-decisions';
import {
    findCourtesyGrantByReason,
    findRunningTrial,
    listCourtesyCandidates,
    readCourtesyGrantMonths,
    readHasOpenPause,
    readLiveCourtesyGrant,
    readUserActive
} from './referral-reward-store';

/** The reason a courtesy month carries, also how a stale claim finds its grant. */
export function referralCourtesyReason(referralId: string): string {
    return `referral:${referralId}`;
}

/** The snapshot a courtesy claim records: the grant live on the subscription now. */
async function courtesySnapshot(input: {
    readonly tx: DrizzleClient;
    readonly subscriptionId: string;
    readonly now: Date;
}): Promise<ReferralCourtesyCandidate> {
    const live = await readLiveCourtesyGrant(input);
    return {
        subscriptionId: input.subscriptionId,
        liveGrantId: live?.id ?? null,
        liveGrantMonths: live?.months ?? 0
    };
}

/**
 * Whether an agreement is the referrer's only title, from the same facts and
 * predicate as the "Referidos" screen (`resolveReferrerViewAccess`).
 */
async function readAgreementOnly(input: {
    readonly tx: DrizzleClient;
    readonly userId: string;
    readonly now: Date;
}): Promise<boolean> {
    const facts = await referralEligibilityReader.readFacts(input);
    const pause = await referralEligibilityReader.readCourtesyPauseFact(input);
    return isAgreementOnlyReferrer({ ...facts, ...pause });
}

/**
 * Picks where a pending reward goes: the first PRINCIPAL the courtesy preflight
 * accepts, else the running trial, else nothing (see `pickReferralRewardTarget`).
 *
 * @param input.tx - The reservation transaction
 * @param input.userId - The referrer
 * @param input.now - The sweep's clock
 * @returns The target, with the claim snapshot for a courtesy
 */
export async function selectReferralRewardTarget(input: {
    readonly tx: DrizzleClient;
    readonly userId: string;
    readonly now: Date;
}): Promise<ReferralRewardTarget> {
    const { tx, userId, now } = input;
    const active = await readUserActive({ tx, userId, now });
    if (!active)
        return pickReferralRewardTarget({
            active,
            courtesy: null,
            courtesyRefusal: null,
            trialVertical: null,
            agreementOnly: false
        });
    let courtesy: ReferralCourtesyCandidate | null = null;
    let courtesyRefusal: string | null = null;
    for (const subscriptionId of await listCourtesyCandidates({ tx, userId })) {
        const preflight = await preflightTemporaryCourtesy({ db: tx, subscriptionId, now });
        if (preflight.ok) {
            courtesy = await courtesySnapshot({ tx, subscriptionId, now });
            break;
        }
        courtesyRefusal ??= preflight.reason;
    }
    const trial = courtesy ? null : await findRunningTrial({ tx, userId, now });
    return pickReferralRewardTarget({
        active,
        courtesy,
        courtesyRefusal,
        trialVertical: trial?.vertical ?? null,
        agreementOnly: await readAgreementOnly({ tx, userId, now })
    });
}

/** What a stale courtesy claim resolves to, with what the engine needs to act on it. */
export type StaleCourtesyAction =
    | {
          readonly action: 'CONFIRM_GRANT';
          readonly grant: { readonly id: string; readonly endsAt: Date };
      }
    | { readonly action: 'RETRY_SAME_TARGET'; readonly claim: ReferralRewardClaim }
    | { readonly action: 'STUCK' };

/**
 * Reads what a stale courtesy claim needs and resolves it with
 * `resolveStaleCourtesyClaim`. A retry gets a new claim on the SAME
 * subscription, with a fresh snapshot and nonce.
 *
 * @param input.tx - The reservation transaction
 * @param input.referralId - The referral
 * @param input.claim - The stale courtesy claim
 * @param input.now - The sweep's clock
 * @returns The action
 */
export async function resolveStaleCourtesy(input: {
    readonly tx: DrizzleClient;
    readonly referralId: string;
    readonly claim: Extract<ReferralRewardClaim, { readonly kind: 'COURTESY' }>;
    readonly now: Date;
}): Promise<StaleCourtesyAction> {
    const { tx, claim, now } = input;
    const own = await findCourtesyGrantByReason({
        tx,
        reason: referralCourtesyReason(input.referralId)
    });
    const resolution = resolveStaleCourtesyClaim({
        ownGrantFound: own !== null,
        snapshotGrantId: claim.liveGrantId,
        snapshotGrantMonths: claim.liveGrantMonths,
        snapshotGrantMonthsNow: claim.liveGrantId
            ? await readCourtesyGrantMonths({ tx, courtesyGrantId: claim.liveGrantId })
            : null,
        hasOpenPause: await readHasOpenPause({ tx, subscriptionId: claim.subscriptionId })
    });
    if (resolution.action === 'CONFIRM_GRANT' && own)
        return { action: 'CONFIRM_GRANT', grant: own };
    if (resolution.action === 'RETRY_SAME_TARGET')
        return {
            action: 'RETRY_SAME_TARGET',
            claim: {
                kind: 'COURTESY',
                ...(await courtesySnapshot({ tx, subscriptionId: claim.subscriptionId, now })),
                nonce: crypto.randomUUID()
            }
        };
    return { action: 'STUCK' };
}
