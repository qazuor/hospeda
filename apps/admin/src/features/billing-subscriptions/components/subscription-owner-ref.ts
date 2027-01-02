import type { AdminSubscriptionListItemHttp, EntityRef } from '@repo/schemas';

/** The owner of a subscription as the entity reference the panel names people with. */
export function subscriptionOwnerRef(
    owner: NonNullable<AdminSubscriptionListItemHttp['owner']>
): EntityRef {
    return {
        type: 'user',
        id: owner.id,
        status: owner.deleted ? 'deleted' : 'ok',
        name: owner.displayName?.trim() || owner.email || null,
        context: []
    };
}
