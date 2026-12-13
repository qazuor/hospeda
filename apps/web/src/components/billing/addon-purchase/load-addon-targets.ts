import type { AddonOffersResponse } from '@repo/schemas';
import {
    billingSubscriptionApi,
    type PublishVerticalSlug,
    publishApi
} from '@/lib/api/endpoints-protected';
import { visibleApiMessage } from '@/lib/api-errors';
import { noSubscriptionReason } from '@/lib/billing/addon-account-verticals';
import {
    type AddonSubscriptionTarget,
    eligibleSubscriptionTargets,
    eligibleTargets
} from '@/lib/billing/addon-purchase';
import type { AddonTarget } from './AddonTargetPicker';

type Offer = AddonOffersResponse['items'][number];

const PUBLISH_VERTICALS = ['accommodation', 'venue', 'experience'] as const;

/**
 * Read the owner's subscriptions and keep those a subscription-scoped offer can hang from.
 * Throws an `Error` carrying the visible message when the read fails.
 *
 * @param input.offer - The selected offer.
 * @param input.fallbackMessage - Copy when the API gives none.
 */
export async function loadSubscriptionTargets(input: {
    readonly offer: Offer;
    readonly fallbackMessage: string;
}): Promise<{
    readonly items: readonly AddonSubscriptionTarget[];
    readonly emptyReason: 'INACTIVE' | 'NONE';
}> {
    const result = await billingSubscriptionApi.listMine({});
    if (!result.ok)
        throw new Error(visibleApiMessage({ error: result.error }) ?? input.fallbackMessage);
    return {
        items: eligibleSubscriptionTargets({
            subscriptions: result.data.subscriptions,
            compatibleVerticals: input.offer.compatibleVerticals
        }),
        emptyReason: noSubscriptionReason({
            subscriptions: result.data.subscriptions,
            compatibleVerticals: input.offer.compatibleVerticals
        })
    };
}

/**
 * Read the owner's listings in every vertical a listing-scoped offer fits and keep the eligible
 * ones. Throws an `Error` carrying the visible message when a read fails.
 *
 * @param input.offer - The selected offer.
 * @param input.fallbackMessage - Copy when the API gives none.
 */
export async function loadListingTargets(input: {
    readonly offer: Offer;
    readonly fallbackMessage: string;
}): Promise<readonly AddonTarget[]> {
    const verticals = input.offer.compatibleVerticals.filter(
        (vertical): vertical is PublishVerticalSlug =>
            PUBLISH_VERTICALS.includes(vertical as PublishVerticalSlug)
    );
    const reads = await Promise.all(
        verticals.map(async (vertical) => {
            const result = await publishApi.listingNotices({ vertical });
            if (!result.ok)
                throw new Error(
                    visibleApiMessage({ error: result.error }) ?? input.fallbackMessage
                );
            return result.data.items.map((item) => ({ ...item, vertical }));
        })
    );
    return eligibleTargets({
        items: reads.flat(),
        compatibleVerticals: input.offer.compatibleVerticals
    });
}
