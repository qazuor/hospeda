/**
 * The `max_active_promotions` check of the accommodation promotion doors.
 *
 * A promotion holds a slot from the moment it is active and until it finishes, even
 * when its start is in the future (owner decision 2026-12-27, the rule venues and
 * experiences already had). Otherwise an owner could schedule more promotions than the
 * plan allows and have them all running at once.
 *
 * Creating takes a slot; so does publishing a draft, resuming a paused promotion or
 * renewing a finished one. An edit of a promotion that already holds a slot asks for
 * nothing, so an owner above the cap after a downgrade can still edit what they have.
 *
 * @module routes/owner-promotion/protected/activation-limit
 */

import { ownerPromotionModel } from '@repo/db';
import { LifecycleStatusEnum } from '@repo/schemas';

/** The fields that decide whether a promotion holds a slot. */
interface SlotState {
    readonly lifecycleState?: unknown;
    readonly validUntil?: unknown;
}

/** What `enforceUserGate` compares with the cap of the plan. */
interface SlotRequest {
    readonly key: string;
    readonly requested: number;
}

/** Active and not finished, the definition `countActiveForAccommodationOwner` uses. */
const holdsSlot = ({ lifecycleState, validUntil }: SlotState): boolean =>
    lifecycleState === LifecycleStatusEnum.ACTIVE &&
    (!validUntil || new Date(validUntil as string | Date).getTime() >= Date.now());

/**
 * One more slot over those the owner's accommodation promotions already hold.
 *
 * @param args.ownerId - The owner whose promotions are counted.
 */
export async function newPromotionSlot({
    ownerId
}: {
    readonly ownerId: string;
}): Promise<SlotRequest> {
    const held = await ownerPromotionModel.countActiveForAccommodationOwner({ ownerId });
    return { key: 'max_active_promotions', requested: held + 1 };
}

/**
 * The `limit` argument of `enforceUserGate` for an edit, or `undefined` when the
 * edit does not take a new slot.
 *
 * @param args.ownerId - The owner whose promotions are counted.
 * @param args.body - The validated request body.
 * @param args.existing - The stored promotion.
 */
export function activationLimit({
    ownerId,
    existing,
    body
}: {
    readonly ownerId: string;
    readonly existing: SlotState | null | undefined;
    readonly body: Record<string, unknown>;
}): (() => Promise<SlotRequest>) | undefined {
    if (!existing || holdsSlot(existing)) return undefined;
    const resulting = {
        lifecycleState: body.lifecycleState ?? existing.lifecycleState,
        validUntil: body.validUntil === undefined ? existing.validUntil : body.validUntil
    };
    return holdsSlot(resulting) ? () => newPromotionSlot({ ownerId }) : undefined;
}
