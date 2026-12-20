import {
    addonInstances,
    and,
    eq,
    getDb,
    isNotNull,
    isNull,
    or,
    type SelectAddonInstance
} from '@repo/db';
import { createLogger } from '@repo/logger';
import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../../types';
import { PURCHASE_IDENTITY_BUSY_REASON } from './purchase-addon-types';

const logger = createLogger('addon-purchase');

/** The purchase identity a request asks for: one live addon per (owner, product, target, event). */
export interface PurchaseIdentity {
    readonly ownerId: string;
    readonly productId: string;
    readonly targetId: string | null;
    /** HOS-2288: the featured event, or null for any other add-on. */
    readonly eventId?: string | null;
}

/**
 * Reads the committed purchase that holds an identity under `uq_addon_instance_purchase_identity`:
 * a purchase waiting for payment, or an active one with a complement. It reads outside any
 * transaction, so a purchase another request inserted but has not committed yet is not seen.
 *
 * @param input.identity - The owner, product and target the request asks for
 * @returns The occupant, or `{ occupant: null }` when no committed purchase holds the identity
 */
export async function readIdentityOccupant(input: {
    readonly identity: PurchaseIdentity;
}): Promise<{ readonly occupant: SelectAddonInstance | null }> {
    const { identity } = input;
    const [occupant] = await getDb()
        .select()
        .from(addonInstances)
        .where(
            and(
                eq(addonInstances.ownerId, identity.ownerId),
                eq(addonInstances.productId, identity.productId),
                identity.targetId === null
                    ? isNull(addonInstances.targetId)
                    : eq(addonInstances.targetId, identity.targetId),
                identity.eventId == null
                    ? isNull(addonInstances.eventId)
                    : eq(addonInstances.eventId, identity.eventId),
                or(
                    eq(addonInstances.status, 'PENDING_AUTHORIZATION'),
                    and(
                        eq(addonInstances.status, 'ACTIVE'),
                        isNotNull(addonInstances.complementSubscriptionId)
                    )
                )
            )
        )
        .limit(1);
    return { occupant: occupant ?? null };
}

/** How long a request that lost the identity waits for the purchase holding it to commit. */
const OCCUPANT_WAIT_MS = 2_000;
/** The pause between two reads of the identity while waiting. */
const OCCUPANT_POLL_MS = 50;

/**
 * HOS-2518: reads the purchase that holds the identity a request collided with, waiting a
 * bounded time when none is committed.
 *
 * The read can come back empty after a 23505 when two tabs retry the same expired page purchase:
 * the other tab released the old purchase (ABANDONED) after this one collided with it, and its
 * new purchase is not committed yet. That gap has two parts. First the other tab's release is
 * committed while its new insert has not started (it re-reads the product and the policy before
 * opening its transaction), and nothing is held there that this request could wait on. Then its
 * insert transaction is open and uncommitted. A lock on the identity would cover only the second
 * part unless it spanned the release and the insert, which are separate transactions shared with
 * A3. So this re-reads with a short pause until a committed purchase appears: it never writes,
 * and it answers the live purchase as soon as the other tab commits.
 *
 * It covers recurring (PERIODICO) purchases too: any identity conflict whose re-read comes back
 * empty (an occupant released or expired by another entry in between) waits here the same way.
 *
 * @param input.identity - The owner, product and target the request asked for
 * @returns The committed purchase that holds the identity
 * @throws ServiceError (`SERVICE_UNAVAILABLE`, reason `PURCHASE_IDENTITY_BUSY`) when no purchase
 *   holds the identity by the end of the wait: this request created nothing, so the owner can
 *   retry with the same order id
 */
export async function awaitIdentityOccupant(input: {
    readonly identity: PurchaseIdentity;
}): Promise<SelectAddonInstance> {
    const deadline = Date.now() + OCCUPANT_WAIT_MS;
    for (;;) {
        const { occupant } = await readIdentityOccupant({ identity: input.identity });
        if (occupant) return occupant;
        if (Date.now() >= deadline) break;
        await new Promise((resolve) => setTimeout(resolve, OCCUPANT_POLL_MS));
    }
    // Only the identity: the request passed in also carries the payer's declared email.
    const { ownerId, productId, targetId, eventId } = input.identity;
    logger.warn(
        { ownerId, productId, targetId, eventId },
        'HOS-2518: no purchase holds the identity after a purchase identity conflict'
    );
    throw new ServiceError(
        ServiceErrorCode.SERVICE_UNAVAILABLE,
        'Another purchase of this addon was changing; try again',
        undefined,
        PURCHASE_IDENTITY_BUSY_REASON
    );
}
