/**
 * WHICH live addons of an owner nothing holds any more in the given verticals. Reads only: the
 * callers cancel through `applyA5`. Shared by the revocation of a permanent grant (HOS-4522) and
 * by the pass over closed plan checkouts (HOS-4523), so both follow one rule (DEC-ADDON-007).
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
import { isAddonInstanceOrphaned } from './addon-orphanhood.js';
import type { AddonOrphanhoodPorts } from './addon-orphanhood-ports.js';
import { findTrialLapseCandidates, findTrialLapseCover } from './trial-lapse-pack-candidates.js';

/**
 * The live addons of the owner without any plan.
 *
 * - `LISTING` and `USER` addons reached by one of `verticals` are kept while the owner has a live
 *   principal (a checkout in progress included) or a running trial in a vertical that covers them,
 *   the same rule a lapsed trial follows (HOS-3206).
 * - `VERTICAL_SUBSCRIPTION` addons are reached when their target subscription is of one of
 *   `verticals`; the orphanhood predicate decides.
 * - An addon on a listing that no longer resolves is skipped and logged: it belongs to the
 *   listing-purge flow and must not block the caller.
 *
 * @param input.tx - The act's transaction, or a client for a preview
 * @param input.ownerId - The owner of the addons
 * @param input.verticals - The verticals that lost their plan
 * @param input.excludeInstanceIds - Addons the caller already handles by another clause
 * @param ports - `políticaDeAddon`, `ficha`, live anchors and payments
 * @returns The instance ids, ordered
 */
export async function findAddonsWithoutPlan(
    input: {
        readonly tx: DrizzleClient;
        readonly ownerId: string;
        readonly verticals: readonly string[];
        readonly excludeInstanceIds?: readonly string[];
    },
    ports: AddonOrphanhoodPorts
): Promise<readonly string[]> {
    const { tx, ownerId } = input;
    const verticals = [...new Set(input.verticals)];
    if (verticals.length === 0) return [];
    const seen = new Set<string>(input.excludeInstanceIds ?? []);
    const orphaned: string[] = [];

    for (const vertical of verticals) {
        const { candidates } = await findTrialLapseCandidates(
            { tx, userId: ownerId, vertical },
            ports
        );
        for (const candidate of candidates) {
            if (seen.has(candidate.id)) continue;
            seen.add(candidate.id);
            const cover = await findTrialLapseCover({
                tx,
                userId: ownerId,
                verticals: candidate.coverVerticals
            });
            if (cover !== null) continue;
            if (
                await isAddonInstanceOrphaned(
                    { tx, instance: candidate, scopeType: candidate.scopeType },
                    ports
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
                eq(addonInstances.ownerId, ownerId),
                eq(subscriptions.userId, ownerId),
                inArray(subscriptions.vertical, verticals),
                inArray(addonInstances.status, ['PENDING_AUTHORIZATION', 'ACTIVE'])
            )
        );
    for (const { addonVersionId, ...instance } of targeted) {
        if (seen.has(instance.id)) continue;
        const { scopeType } = await ports.addonPolicy({ addonVersionId });
        if (scopeType !== 'VERTICAL_SUBSCRIPTION') continue;
        if (await isAddonInstanceOrphaned({ tx, instance, scopeType }, ports))
            orphaned.push(instance.id);
    }
    return orphaned.sort();
}
