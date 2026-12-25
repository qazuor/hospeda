import type { AddonOffersResponse } from '@repo/schemas';
import { type MutableRefObject, useEffect } from 'react';

type Offer = AddonOffersResponse['items'][number];

/**
 * Selects the offer named by `?product=<slug>` once, when the screen is not a purchase return.
 * HOS-3221: it is not marked done while the product is absent, because an add-on the owner
 * holds can stay hidden until the active instances load.
 *
 * @param input.attempted - Set by any selection; ends the preselection.
 * @param input.returnOrderRequestId - The purchase the owner came back for, if any.
 * @param input.offers - The offers on screen.
 * @param input.view - The current view.
 * @param input.selectOffer - Opens an offer.
 */
export function useAddonProductPreselection(input: {
    readonly attempted: MutableRefObject<boolean>;
    readonly returnOrderRequestId: string | null;
    readonly offers: readonly Offer[];
    readonly view: string;
    readonly selectOffer: (offer: Offer) => Promise<void>;
}) {
    const { attempted, returnOrderRequestId, offers, view, selectOffer } = input;
    useEffect(() => {
        if (attempted.current || returnOrderRequestId || view !== 'OFFERS' || offers.length === 0)
            return;
        const slug = new URLSearchParams(window.location.search).get('product');
        const selected = offers.find((candidate) => candidate.slug === slug);
        if (selected) void selectOffer(selected);
    }, [attempted, returnOrderRequestId, offers, selectOffer, view]);
}
