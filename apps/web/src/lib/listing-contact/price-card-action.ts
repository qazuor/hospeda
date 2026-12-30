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

/** An in-page anchor such as `#venue-menu`: the only shape an own carta link takes. */
const IN_PAGE_ANCHOR_PATTERN = /^#[A-Za-z][\w-]*$/;

/**
 * The venue card's primary action once its own carta is known (HOS-4527).
 *
 * A carta loaded in Hospeda (sections or PDF) makes «Ver carta» the primary
 * action, pointing at the page's own carta section, whether or not the owner
 * also published an external menu link. The external link, when there is one,
 * stays next to it. Without an own carta the resolved action is kept as is.
 *
 * @param input.action - What `resolvePriceCardAction` chose for the card.
 * @param input.ownCartaHref - In-page anchor of the own carta, when the page draws one.
 * @returns The primary action and, when it applies, the external menu link to show beside it.
 */
export function resolveVenueSummaryAction({
    action,
    ownCartaHref
}: {
    readonly action: PriceCardAction;
    readonly ownCartaHref?: string;
}): { readonly primary: PriceCardAction; readonly externalMenuHref?: string } {
    if (!ownCartaHref || !IN_PAGE_ANCHOR_PATTERN.test(ownCartaHref)) return { primary: action };
    const primary: PriceCardAction = {
        kind: 'menu',
        labelKey: `${COPY}.bar.viewMenu`,
        href: ownCartaHref
    };
    return action.kind === 'menu' ? { primary, externalMenuHref: action.href } : { primary };
}
