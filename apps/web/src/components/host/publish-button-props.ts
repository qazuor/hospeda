/**
 * @file publish-button-props.ts
 * @description The contract of the publish button with the cards that mount it.
 */

import type { PublishVerticalSlug } from '@/lib/api/endpoints-protected';
import type { SupportedLocale } from '@/lib/i18n';
import type { ListingQrNotice } from '@/lib/listing/listing-qr-page';
import type { PublishAffordance } from '@/lib/publish/subscribe-button';
import type { UnitListing } from '@/lib/publish/unit-publish-selection';

/**
 * Props for the PublishButton component.
 */
export interface PublishButtonProps {
    /** Listing identifier. */
    readonly listingId: string;
    /** Listing vertical. */
    readonly vertical: PublishVerticalSlug;
    /** Current locale, used to build the plans-page link on `subscription_required`. */
    readonly locale: SupportedLocale;
    /** Label for the main primary button (already-translated string). */
    readonly label: string;
    /** Bold headline shown in the confirmation step (already-translated). */
    readonly confirmTitle: string;
    /** Trial-explainer note shown under the headline (already-translated). */
    readonly confirmNote: string;
    /** Label for the "Yes, publish" confirm button (already-translated). */
    readonly confirmYes: string;
    /** Label for the "Cancel" button (already-translated). */
    readonly confirmNo: string;
    /** Error message shown on generic API failure (already-translated). */
    readonly errorText: string;
    /**
     * Message for `403 subscription_required` (already-translated). Kept for
     * the callers' contract; since HOS-1492 that branch shows the row 21
     * "subscribe to publish" notice instead, the same as the `checkout`
     * affordance.
     */
    readonly subscriptionRequiredMessage: string;
    /** Label for the link to the plans page in that same case (already-translated). */
    readonly subscriptionRequiredCta: string;
    /**
     * Message shown when publish fails because the listing is missing
     * publish requirements. Takes a `{{fields}}` placeholder, which is filled
     * with the fields the SERVER said were missing (already-translated).
     *
     * It used to be a fixed sentence naming capacity, guests and bathrooms for
     * every 400 whatsoever, which in production told a host that guests and
     * bedrooms were missing from a form showing 11 and 3 (H-94).
     */
    readonly missingRequirementsMessage: string;
    /** Label for the link to the editor in that same case (already-translated). */
    readonly missingRequirementsCta: string;
    /**
     * What the server would do if this owner published right now, resolved by
     * `resolvePublishAffordance` from `subscribe-destination` (HOS-1668). When
     * `canPublish` is false the button does not offer to publish at all (H-99):
     * `checkout` offers the plan, `noPlans` the no-plans notice and `unknown`
     * (a failed read) the check-failed status line.
     *
     * Do NOT re-derive any of this here (no destination, plan-list or trial-day
     * comparisons). One side owns the rule, and it is the server.
     */
    readonly affordance: PublishAffordance;
    /**
     * Status line shown when the destination read failed (`affordance.kind ===
     * 'unknown'`), already-translated. Never the API's own error message.
     */
    readonly checkFailedText: string;
    /**
     * The trial line for the confirm step (already-translated, with the day
     * count interpolated). Rendered ONLY when `affordance.startsTrial` is true.
     *
     * It may say "sin tarjeta", because in that branch it is true: HOS-1012's
     * trial is a local row with no MercadoPago preapproval, and signup collects
     * no card. It must never appear in the `subscription_required` branch,
     * where the trial is already spent and a free-run promise would be a lie.
     */
    readonly confirmTrialNote: string;
    /** Label for the "choose a plan" action shown in place of Publish. */
    readonly choosePlanLabel: string;
    /**
     * The one-time "your QR is ready" notice (HOS-2688), already translated.
     * Pass it ONLY for a first publish (a draft's «Publicar», never «Publicar
     * de nuevo»). On success it is queued as a toast for the page the reload
     * lands on, once per listing (`announceListingQrPageOnce`).
     */
    readonly qrNotice?: ListingQrNotice;
    /**
     * Set only for a complex or hotel (HOS-55): the confirmation is then the dialog where the owner
     * sees and chooses the units that go out. A common listing keeps the inline one.
     */
    readonly unitListing?: UnitListing;
}
