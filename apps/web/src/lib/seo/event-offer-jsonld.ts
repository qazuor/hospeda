/** Schema.org offer data supported by the event JSON-LD. */
export interface EventOffer {
    readonly type: 'Offer' | 'AggregateOffer';
    readonly priceCurrency: string;
    readonly price?: number;
    readonly lowPrice?: number;
    readonly highPrice?: number;
    readonly url?: string;
    readonly availability?: 'InStock' | 'SoldOut' | 'PreOrder';
    readonly validFrom?: string;
}

/**
 * Builds an event offer without inferring ticket stock or sale dates from the event dates.
 *
 * @param input.offer - Known pricing, URL, availability and sale-start data for the offer.
 * @returns The schema.org offer node, with an absolute vocabulary URL for known availability.
 */
export function buildEventOfferJsonLd({ offer }: { readonly offer: EventOffer }) {
    const { type, availability, ...fields } = offer;
    return {
        '@type': type,
        ...fields,
        availability: availability ? `https://schema.org/${availability}` : undefined
    };
}
