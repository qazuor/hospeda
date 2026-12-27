/**
 * The `max_active_promotions` check of the accommodation EDIT doors (PUT, PATCH).
 *
 * Creating counts the owner's active promotions against the cap; publishing a draft,
 * resuming a paused one or renewing a finished one takes a slot just the same, so it
 * reads the same count. An edit of a promotion that already holds a slot asks for
 * nothing, so an owner above the cap after a downgrade can still edit what they have.
 *
 * @module routes/owner-promotion/protected/activation-limit
 */

import { LifecycleStatusEnum } from '@repo/schemas';
import { type Actor, type OwnerPromotionService, ServiceError } from '@repo/service-core';

/** The fields that decide whether a promotion holds a slot. */
interface SlotState {
    readonly lifecycleState?: unknown;
    readonly validFrom?: unknown;
    readonly validUntil?: unknown;
}

const timeOf = (value: unknown): number => new Date(value as string | Date).getTime();

/** Active and not finished, whether or not it has started. */
const isLive = ({ lifecycleState, validUntil }: SlotState): boolean =>
    lifecycleState === LifecycleStatusEnum.ACTIVE &&
    (!validUntil || timeOf(validUntil) >= Date.now());

/**
 * The same definition the count uses (`OwnerPromotionService.count`): live and already
 * started. A scheduled promotion holds no slot until it starts, so moving its start to
 * today takes one.
 */
const holdsSlot = (state: SlotState): boolean =>
    isLive(state) && (!state.validFrom || timeOf(state.validFrom) <= Date.now());

/**
 * The `limit` argument of `enforceUserGate` for an edit, or `undefined` when the
 * edit does not take a new slot.
 *
 * @param args.body - The validated request body.
 * @param args.existing - The stored promotion.
 */
export function activationLimit({
    service,
    actor,
    existing,
    body
}: {
    readonly service: OwnerPromotionService;
    readonly actor: Actor;
    readonly existing: SlotState | null | undefined;
    readonly body: Record<string, unknown>;
}): (() => Promise<{ readonly key: string; readonly requested: number }>) | undefined {
    if (!existing) return undefined;
    const resulting = {
        lifecycleState: body.lifecycleState ?? existing.lifecycleState,
        validFrom: body.validFrom ?? existing.validFrom,
        validUntil: body.validUntil === undefined ? existing.validUntil : body.validUntil
    };
    // Either it goes live (also with a future start) or it starts counting today.
    const goesLive = !isLive(existing) && isLive(resulting);
    const startsCounting = !holdsSlot(existing) && holdsSlot(resulting);
    if (!goesLive && !startsCounting) return undefined;
    return async () => {
        const count = await service.count(actor, {
            lifecycleState: LifecycleStatusEnum.ACTIVE,
            ownerId: actor.id
        } as never);
        if (count.error) throw new ServiceError(count.error.code, count.error.message);
        return { key: 'max_active_promotions', requested: (count.data?.count ?? 0) + 1 };
    };
}
