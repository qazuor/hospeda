import type { EntityInteractionKind } from '@repo/schemas';
import { z } from 'zod';
import { resolveSafeExternalUrl } from '@/lib/safe-external-url';
import { LISTING_BAR_TEL_HREF_PATTERN } from './listing-action-bar';

const COPY = 'accommodations.detail.listingContact';
const emailSchema = z.email();

/** The public CTA and, for direct channels, its final destination. */
export type PriceCardAction =
    | { readonly kind: 'none' }
    | { readonly kind: 'inquire'; readonly labelKey: string }
    | {
          readonly kind: DirectPriceCardKind;
          readonly labelKey: string;
          readonly href: string;
          /**
           * `data-interaction-kind` for the owner-panel counters (HOS-2768). Set
           * only when the caller mapped this channel: the venue page counts its
           * phone taps, the other verticals have no tracker.
           */
          readonly interactionKind?: EntityInteractionKind;
      };

/** The channels a direct price-card CTA can open. */
export type DirectPriceCardKind = 'menu' | 'phone' | 'email';

/**
 * Prefer a published menu, then a dialable phone, then email, then an available
 * inquiry flow. `interactionKinds` maps the direct channels the caller counts to
 * their interaction kind (HOS-2768); an unmapped channel carries none.
 */
export function resolvePriceCardAction({
    menuHref,
    phoneHref,
    email,
    canInquire = false,
    hasPrice = false,
    pricedLabelKey = `${COPY}.bar.contact`,
    interactionKinds = {}
}: {
    readonly menuHref?: string;
    readonly phoneHref?: string | null;
    readonly email?: string | null;
    readonly canInquire?: boolean;
    /**
     * The listing already shows a price (HOS-2964). The inquiry CTA then reads
     * «Contactar»; «Pedir precio» is only for a listing with no price to show.
     */
    readonly hasPrice?: boolean;
    /**
     * Label of the inquiry CTA when the listing has a price. It must be the key
     * the vertical's dock and tabs use, so one action has one name on a page.
     */
    readonly pricedLabelKey?: string;
    readonly interactionKinds?: Partial<Record<DirectPriceCardKind, EntityInteractionKind>>;
}): PriceCardAction {
    const direct = (kind: DirectPriceCardKind, labelKey: string, href: string): PriceCardAction => {
        const interactionKind = interactionKinds[kind];
        return { kind, labelKey, href, ...(interactionKind ? { interactionKind } : {}) };
    };
    const safeMenuHref = resolveSafeExternalUrl(menuHref);
    if (safeMenuHref) return direct('menu', `${COPY}.bar.viewMenu`, safeMenuHref);
    if (phoneHref && LISTING_BAR_TEL_HREF_PATTERN.test(phoneHref)) {
        return direct('phone', `${COPY}.bar.actions.call`, phoneHref);
    }
    const address = emailSchema.safeParse(email?.trim());
    if (address.success) {
        const recipient = encodeURIComponent(address.data).replace(/%40/g, '@');
        return direct('email', `${COPY}.summary.writeEmail`, `mailto:${recipient}`);
    }
    return canInquire
        ? {
              kind: 'inquire',
              labelKey: hasPrice ? pricedLabelKey : `${COPY}.summary.requestPrice`
          }
        : { kind: 'none' };
}
