import { eq, getDb, subscriptions } from '@repo/db';

/** Longest succession chain walked back; a guard against a corrupt cycle, never reached in practice. */
const MAX_CHAIN_LENGTH = 50;

/** Reads the id of the row whose `succeeded_by_id` points at `subscriptionId`, or `null`. */
export type ReadPredecessorId = (input: {
    readonly subscriptionId: string;
}) => Promise<string | null>;

/**
 * The subscription itself plus every predecessor reachable through `succeeded_by_id` (HOS-3025).
 *
 * A revocation refunds the latest credited payment found by walking that chain back
 * (`revocation-payment.ts`), so the refund request it opens can hang from a predecessor's
 * payment. Reading open refunds by the revoked row alone would hide it from its own screen.
 *
 * @param input.subscriptionId - The subscription whose screen is being read
 * @param input.readPredecessorId - Port to the predecessor lookup (the DB one by default)
 * @returns The ids, the subscription first, then its predecessors from nearest to farthest
 */
export async function readSubscriptionChainIds({
    subscriptionId,
    readPredecessorId = readPredecessorIdFromDb
}: {
    readonly subscriptionId: string;
    readonly readPredecessorId?: ReadPredecessorId;
}): Promise<readonly string[]> {
    const ids: string[] = [subscriptionId];
    let current = subscriptionId;
    while (ids.length < MAX_CHAIN_LENGTH) {
        const predecessorId = await readPredecessorId({ subscriptionId: current });
        if (!predecessorId || ids.includes(predecessorId)) break;
        ids.push(predecessorId);
        current = predecessorId;
    }
    return ids;
}

/** Default port: the row whose `succeeded_by_id` is this subscription. */
async function readPredecessorIdFromDb({
    subscriptionId
}: {
    readonly subscriptionId: string;
}): Promise<string | null> {
    const [row] = await getDb()
        .select({ id: subscriptions.id })
        .from(subscriptions)
        .where(eq(subscriptions.succeededById, subscriptionId))
        .limit(1);
    return row?.id ?? null;
}
