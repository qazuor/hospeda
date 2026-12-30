/**
 * HOS-4522: which live addons a revoked grant leaves without any plan. The grant's anchors never
 * titled them (the owner bought and pays them), so A5's third clause does not reach them; their
 * orphanhood does (DEC-ADDON-007, B/16 §4.2). Reads only: `revokePermanentGrant` cancels them and
 * `previewPermanentGrantRevocation` lists them, both from this one function.
 */
import {
    addonInstances,
    addonProducts,
    and,
    type DrizzleClient,
    eq,
    inArray,
    subscriptions
} from '@repo/db';
import { isAddonInstanceOrphaned } from '../addon/addon-orphanhood.js';
import type { AddonOrphanhoodPorts, LiveAnchorReader } from '../addon/addon-orphanhood-ports.js';
import {
    findTrialLapseCandidates,
    findTrialLapseCover
} from '../addon/trial-lapse-pack-candidates.js';

/**
 * `uq_permanent_grant_live_beneficiary` allows one live grant per beneficiary, so once this one
 * is revoked no anchor of theirs is live. Stating it lets the preview, which runs while the grant
 * is still live, answer exactly what the act will do.
 */
const NO_LIVE_ANCHORS: LiveAnchorReader = { hasLiveAnchor: async () => false };

/**
 * The live addons of the beneficiary that nothing holds once the grant is revoked.
 *
 * - `LISTING` and `USER` addons reached by a revoked vertical are kept while the owner has a live
 *   principal (a checkout in progress included) or a running trial in a vertical that covers them,
 *   the same rule a lapsed trial follows (HOS-3206).
 * - `VERTICAL_SUBSCRIPTION` addons are reached when their target subscription is of a revoked
 *   vertical; the orphanhood predicate decides.
 * - An addon on a listing that no longer resolves is skipped and logged: it belongs to the
 *   listing-purge flow and must not block the revocation.
 *
 * @param input.tx - The act's transaction, or a client for the preview
 * @param input.beneficiaryUserId - The owner losing the grant
 * @param input.verticals - The verticals the grant anchored
 * @param input.excludeInstanceIds - Addons the grant titled, already handled by A5's grant clause
 * @param ports - `políticaDeAddon`, `ficha` and payments
 * @returns The instance ids, ordered
 */
export async function findAddonsOrphanedByRevocation(
    input: {
        readonly tx: DrizzleClient;
        readonly beneficiaryUserId: string;
        readonly verticals: readonly string[];
        readonly excludeInstanceIds: readonly string[];
    },
    ports: AddonOrphanhoodPorts
): Promise<readonly string[]> {
    const { tx, beneficiaryUserId } = input;
    const verticals = [...new Set(input.verticals)];
    if (verticals.length === 0) return [];
    const orphanPorts: AddonOrphanhoodPorts = { ...ports, liveAnchors: NO_LIVE_ANCHORS };
    const seen = new Set<string>(input.excludeInstanceIds);
    const orphaned: string[] = [];

    for (const vertical of verticals) {
        const { candidates } = await findTrialLapseCandidates(
            { tx, userId: beneficiaryUserId, vertical },
            ports
        );
        for (const candidate of candidates) {
            if (seen.has(candidate.id)) continue;
            seen.add(candidate.id);
            const cover = await findTrialLapseCover({
                tx,
                userId: beneficiaryUserId,
                verticals: candidate.coverVerticals
            });
            if (cover !== null) continue;
            if (
                await isAddonInstanceOrphaned(
                    { tx, instance: candidate, scopeType: candidate.scopeType },
                    orphanPorts
                )
            )
                orphaned.push(candidate.id);
        }
    }

    const targeted = await tx
        .select({
            id: addonInstances.id,
            ownerId: addonInstances.ownerId,
            targetId: addonInstances.targetId,
            addonVersionId: addonInstances.addonVersionId,
            compatibleVerticals: addonProducts.compatibleVerticals
        })
        .from(addonInstances)
        .innerJoin(addonProducts, eq(addonProducts.id, addonInstances.productId))
        .innerJoin(subscriptions, eq(subscriptions.id, addonInstances.targetId))
        .where(
            and(
                eq(addonInstances.ownerId, beneficiaryUserId),
                eq(subscriptions.userId, beneficiaryUserId),
                inArray(subscriptions.vertical, verticals),
                inArray(addonInstances.status, ['PENDING_AUTHORIZATION', 'ACTIVE'])
            )
        );
    for (const { addonVersionId, ...instance } of targeted) {
        if (seen.has(instance.id)) continue;
        const { scopeType } = await ports.addonPolicy({ addonVersionId });
        if (scopeType !== 'VERTICAL_SUBSCRIPTION') continue;
        if (await isAddonInstanceOrphaned({ tx, instance, scopeType }, orphanPorts))
            orphaned.push(instance.id);
    }
    return orphaned.sort();
}
