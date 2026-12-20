import type { AddonOffersResponse } from '@repo/schemas';
import { useEffect, useRef } from 'react';

type Offer = AddonOffersResponse['items'][number];

/**
 * Selects the offer named by `?product=<slug>` once, when the offers are shown for the first
 * time and the screen is not a purchase return.
 *
 * @param input.returnOrderRequestId - The purchase the owner came back for, if any.
 * @param input.offers - The offers on screen.
 * @param input.view - The current view.
 * @param input.selectOffer - Opens an offer.
 */
export function useAddonProductPreselection(input: {
    readonly returnOrderRequestId: string | null;
    readonly offers: readonly Offer[];
    readonly view: string;
    readonly selectOffer: (offer: Offer) => Promise<void>;
}) {
    const { returnOrderRequestId, offers, view, selectOffer } = input;
    const attempted = useRef(false);
    useEffect(() => {
        if (attempted.current || returnOrderRequestId || view !== 'OFFERS' || offers.length === 0)
            return;
        attempted.current = true;
        const slug = new URLSearchParams(window.location.search).get('product');
        if (!slug) return;
        const selected = offers.find((candidate) => candidate.slug === slug);
        if (selected) void selectOffer(selected);
    }, [returnOrderRequestId, offers, selectOffer, view]);
}
