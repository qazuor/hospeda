import {
    addonInstances,
    and,
    type DrizzleClient,
    eq,
    FEATURED_EVENT_ENTITLEMENT_KEY,
    inArray,
    ne,
    or,
    venueEvents
} from '@repo/db';
import { isVenueEventPast, ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../../types';
import type { PurchaseAddonInput } from './purchase-addon-types';

/**
 * HOS-2288 R-2: whether the product's version sells a featured event. The key comes from the
 * add-on policy (the version's entitlement keys), so no table is read.
 */
export function carriesFeaturedEvent(policy: {
    readonly entitlementKeys: readonly string[];
}): boolean {
    return policy.entitlementKeys.includes(FEATURED_EVENT_ENTITLEMENT_KEY);
}

/**
 * HOS-2288: the shape rule of the event on a purchase. A product that carries `featured_event`
 * needs an `eventId`; any other product must not receive one (`event_id` lives only on
 * `featured_event` versions). Both are a 400 and need no read.
 *
 * @param input.policy - The add-on policy of the product's version
 * @param input.eventId - The event the request asked for, or null
 * @throws ServiceError `VALIDATION_ERROR` when the event is missing or unexpected
 */
export function assertPurchaseEventShape(input: {
    readonly policy: { readonly entitlementKeys: readonly string[] };
    readonly eventId: string | null;
}): void {
    const needsEvent = carriesFeaturedEvent(input.policy);
    if (needsEvent && input.eventId === null)
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            'eventId is required for a featured event add-on'
        );
    if (!needsEvent && input.eventId !== null)
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            'eventId is only valid for a featured event add-on'
        );
}

/**
 * HOS-2288: resolves the event of a featured event purchase, inside the purchase transaction and
 * after the target (the buyer's listing) was validated.
 *
 * - The event must exist, belong to the target venue, be switched on and not be a one-off already
 *   past (the shared lifecycle helper decides "past"): otherwise `TARGET_NOT_FOUND`, which the
 *   API answers 404, never 403.
 * - The event must not already carry a live featured purchase (`PENDING_AUTHORIZATION` or
 *   `ACTIVE`): otherwise `EVENT_ALREADY_FEATURED`. A pending purchase of the SAME owner and
 *   product is not a refusal here: it is the owner coming back to pay, which the purchase
 *   identity handling resumes.
 *
 * @param input.tx - The purchase transaction
 * @param input.request - The validated purchase input (`eventId` is set)
 * @param input.now - The instant "past" is measured against
 * @returns A refusal reason, or `null` when the event can be featured
 */
export async function resolvePurchaseEvent(input: {
    readonly tx: DrizzleClient;
    readonly request: Pick<PurchaseAddonInput, 'ownerId' | 'productId' | 'targetId'> & {
        readonly eventId: string | null;
    };
    readonly now: Date;
}): Promise<{ readonly reason: 'TARGET_NOT_FOUND' | 'EVENT_ALREADY_FEATURED' } | null> {
    const { tx, request, now } = input;
    if (request.eventId === null || request.targetId === null)
        return { reason: 'TARGET_NOT_FOUND' };
    const [event] = await tx
        .select({
            isActive: venueEvents.isActive,
            recurrence: venueEvents.recurrence,
            date: venueEvents.date,
            startTime: venueEvents.startTime,
            endTime: venueEvents.endTime
        })
        .from(venueEvents)
        .where(and(eq(venueEvents.id, request.eventId), eq(venueEvents.venueId, request.targetId)))
        .limit(1);
    if (!event?.isActive || isVenueEventPast({ event, now })) return { reason: 'TARGET_NOT_FOUND' };
    const [live] = await tx
        .select({ id: addonInstances.id })
        .from(addonInstances)
        .where(
            and(
                eq(addonInstances.eventId, request.eventId),
                inArray(addonInstances.status, ['PENDING_AUTHORIZATION', 'ACTIVE']),
                or(
                    ne(addonInstances.ownerId, request.ownerId),
                    ne(addonInstances.productId, request.productId),
                    ne(addonInstances.status, 'PENDING_AUTHORIZATION')
                )
            )
        )
        .limit(1);
    return live ? { reason: 'EVENT_ALREADY_FEATURED' } : null;
}
