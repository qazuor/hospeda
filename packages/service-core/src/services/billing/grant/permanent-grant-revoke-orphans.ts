/**
 * HOS-4522: which live addons a revoked grant leaves without any plan. The grant's anchors never
 * titled them (the owner bought and pays them), so A5's third clause does not reach them; their
 * orphanhood does (DEC-ADDON-007, B/16 §4.2). Reads only: `revokePermanentGrant` cancels them and
 * `previewPermanentGrantRevocation` lists them, both from this one function.
 */
import type { DrizzleClient } from '@repo/db';
import type { AddonOrphanhoodPorts, LiveAnchorReader } from '../addon/addon-orphanhood-ports.js';
import { findAddonsWithoutPlan } from '../addon/addons-without-plan.js';

/**
 * `uq_permanent_grant_live_beneficiary` allows one live grant per beneficiary, so once this one
 * is revoked no anchor of theirs is live. Stating it lets the preview, which runs while the grant
 * is still live, answer exactly what the act will do.
 */
const NO_LIVE_ANCHORS: LiveAnchorReader = { hasLiveAnchor: async () => false };

/**
 * The live addons of the beneficiary that nothing holds once the grant is revoked
 * ({@link findAddonsWithoutPlan}, with no live anchor).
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
    return findAddonsWithoutPlan(
        {
            tx: input.tx,
            ownerId: input.beneficiaryUserId,
            verticals: input.verticals,
            excludeInstanceIds: input.excludeInstanceIds
        },
        { ...ports, liveAnchors: NO_LIVE_ANCHORS }
    );
}
