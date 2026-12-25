/**
 * HOS-3206: WHICH live packs a lapsed trial puts in question, and WHETHER something else still
 * holds them. Reads only; the cancellation itself is `applyA5` (cancel-packs-on-trial-lapse).
 */
import type { AddonPolicyResponse, VerticalsForBilling } from '@repo/billing-verticals-contract';
import {
    addonInstances,
    addonProducts,
    and,
    type DrizzleClient,
    eq,
    inArray,
    LIVE_SUBSCRIPTION_STATUSES,
    subscriptions,
    trials
} from '@repo/db';
import { createLogger } from '@repo/logger';
import { isListingNotFound } from './addon-listing-soft-deleted.js';
import type { OrphanhoodCandidate } from './addon-orphanhood.js';

const logger = createLogger('trial-lapse-pack-candidates');

/** The ports the candidate read needs: the anchored scope and the listing a pack targets. */
export interface TrialLapseCandidatePorts {
    readonly addonPolicy: VerticalsForBilling['addonPolicy'];
    readonly listing: VerticalsForBilling['listing'];
}

/** A live pack of the owner that the lapse reaches, plus the verticals it covers. */
export interface TrialLapseCandidate extends OrphanhoodCandidate {
    /** Verticals a plan, trial or courtesy must NOT hold for the pack to be cancelled. */
    readonly coverVerticals: readonly string[];
}

/**
 * The owner's live packs reached by the lapse of the trial of `vertical`: LISTING packs of a
 * listing in that vertical and USER/GLOBAL packs whose product is compatible with it. A
 * VERTICAL_SUBSCRIPTION pack needs a subscription, so a trial never reaches it. A LISTING pack on
 * a listing that no longer resolves is skipped and logged, never aborting the rest.
 *
 * @param input.tx - A transaction or client
 * @param input.userId - The owner whose trial lapsed
 * @param input.vertical - The vertical of the trial
 * @param ports - `políticaDeAddon` and `ficha`
 * @returns The candidates and how many packs were skipped for a deleted listing
 */
export async function findTrialLapseCandidates(
    input: { readonly tx: DrizzleClient; readonly userId: string; readonly vertical: string },
    ports: TrialLapseCandidatePorts
): Promise<{ readonly candidates: readonly TrialLapseCandidate[]; readonly skipped: number }> {
    const { tx, userId, vertical } = input;
    const rows = await tx
        .select({
            id: addonInstances.id,
            ownerId: addonInstances.ownerId,
            targetId: addonInstances.targetId,
            status: addonInstances.status,
            addonVersionId: addonInstances.addonVersionId,
            complementSubscriptionId: addonInstances.complementSubscriptionId,
            compatibleVerticals: addonProducts.compatibleVerticals
        })
        .from(addonInstances)
        .innerJoin(addonProducts, eq(addonProducts.id, addonInstances.productId))
        .where(
            and(
                eq(addonInstances.ownerId, userId),
                inArray(addonInstances.status, ['PENDING_AUTHORIZATION', 'ACTIVE'])
            )
        );
    const candidates: TrialLapseCandidate[] = [];
    let skipped = 0;
    for (const row of rows) {
        const { scopeType } = await ports.addonPolicy({ addonVersionId: row.addonVersionId });
        const base = {
            id: row.id,
            ownerId: row.ownerId,
            targetId: row.targetId,
            status: row.status as OrphanhoodCandidate['status'],
            addonVersionId: row.addonVersionId,
            complementSubscriptionId: row.complementSubscriptionId,
            compatibleVerticals: row.compatibleVerticals,
            scopeType: scopeType as AddonPolicyResponse['scopeType']
        };
        if (scopeType === 'LISTING') {
            if (!row.targetId) continue;
            try {
                const listing = await ports.listing({ listingId: row.targetId });
                if (listing.vertical !== vertical || listing.ownerId !== userId) continue;
            } catch (error) {
                if (!isListingNotFound(error)) throw error;
                skipped++;
                logger.warn(
                    { instanceId: row.id, listingId: row.targetId },
                    'Pack targets a deleted listing; left for the listing-purge flow'
                );
                continue;
            }
            candidates.push({ ...base, coverVerticals: [vertical] });
        } else if (scopeType === 'USER' || scopeType === 'GLOBAL') {
            if (!row.compatibleVerticals.includes(vertical)) continue;
            candidates.push({ ...base, coverVerticals: row.compatibleVerticals });
        }
    }
    return { candidates, skipped };
}

/** What still holds a pack after the lapse, or `null` when nothing does. */
export type TrialLapseCover = 'LIVE_PRINCIPAL' | 'ACTIVE_TRIAL';

/**
 * Whether the owner still holds something in ANY of `verticals` that must keep their pack: a
 * principal in a live row (a checkout in progress, a paid or courtesy-paused plan) or a trial
 * that is running (HOS-3206 S1 and S2). Permanent grants are read by the orphanhood predicate.
 *
 * @param input.tx - The act's transaction
 * @param input.userId - The owner
 * @param input.verticals - The verticals the pack covers
 * @returns What holds the pack, or `null`
 */
export async function findTrialLapseCover(input: {
    readonly tx: DrizzleClient;
    readonly userId: string;
    readonly verticals: readonly string[];
}): Promise<TrialLapseCover | null> {
    const { tx, userId, verticals } = input;
    if (verticals.length === 0) return null;
    const [principal] = await tx
        .select({ id: subscriptions.id })
        .from(subscriptions)
        .where(
            and(
                eq(subscriptions.userId, userId),
                eq(subscriptions.class, 'PRINCIPAL'),
                inArray(subscriptions.vertical, [...verticals]),
                inArray(subscriptions.status, LIVE_SUBSCRIPTION_STATUSES)
            )
        )
        .limit(1);
    if (principal) return 'LIVE_PRINCIPAL';
    const [trial] = await tx
        .select({ id: trials.id })
        .from(trials)
        .where(
            and(
                eq(trials.userId, userId),
                inArray(trials.vertical, [...verticals]),
                eq(trials.status, 'TRIAL_ACTIVE')
            )
        )
        .limit(1);
    return trial ? 'ACTIVE_TRIAL' : null;
}
