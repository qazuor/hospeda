import type { AddonOffersResponse } from '@repo/schemas';
import {
    billingSubscriptionApi,
    type PublishVerticalSlug,
    publishApi
} from '@/lib/api/endpoints-protected';
import { visibleApiMessage } from '@/lib/api-errors';
import { noSubscriptionReason } from '@/lib/billing/addon-account-verticals';
import { isAlreadyGranted } from '@/lib/billing/addon-already-granted';
import {
    type AddonSubscriptionTarget,
    eligibleSubscriptionTargets,
    eligibleTargets
} from '@/lib/billing/addon-purchase';
import type { AddonTarget } from './AddonTargetPicker';

type Offer = AddonOffersResponse['items'][number];

const PUBLISH_VERTICALS = ['accommodation', 'venue', 'experience'] as const;

/**
 * HOS-3221: for the offers some vertical already includes, read their destinations and return,
 * by product id, the destination ids of those where EVERY destination is already included (the
 * offer is then not shown). Best effort: a failed read keeps the offer, and the pickers still
 * disable the destination.
 *
 * @param input.offers - The offers, already narrowed to the account's verticals.
 * @param input.fallbackMessage - Copy when the API gives none.
 */
export async function findFullyIncludedOffers(input: {
    readonly offers: readonly Offer[];
    readonly fallbackMessage: string;
}): Promise<Readonly<Record<string, readonly string[]>>> {
    const { fallbackMessage } = input;
    const entries = await Promise.all(
        input.offers.map(async (offer) => {
            const included = (item: { readonly vertical: string }) =>
                isAlreadyGranted({ offer, vertical: item.vertical });
            if (!offer.compatibleVerticals.some((vertical) => included({ vertical }))) return null;
            try {
                let destinations: readonly { readonly id: string; readonly vertical: string }[] =
                    [];
                if (offer.scopeType === 'VERTICAL_SUBSCRIPTION')
                    destinations = (await loadSubscriptionTargets({ offer, fallbackMessage }))
                        .items;
                else if (offer.scopeType === 'LISTING')
                    destinations = (await loadListingTargets({ offer, fallbackMessage })).map(
                        (item) => ({ id: item.listingId, vertical: item.vertical })
                    );
                if (destinations.length === 0 || !destinations.every(included)) return null;
                return [offer.productId, destinations.map((item) => item.id)] as const;
            } catch {
                return null;
            }
        })
    );
    return Object.fromEntries(entries.filter((entry) => entry !== null));
}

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
