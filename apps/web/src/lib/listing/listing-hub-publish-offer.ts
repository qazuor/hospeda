/**
 * @file listing-hub-publish-offer.ts
 * @description Decides whether the listing hub offers «Publicar» next to its
 * completeness meter (HOS-2919), and reads the server's publish decision only
 * when it does.
 *
 * It reuses the deciders the owner card uses (`resolvePropertyCardActions`,
 * `resolveRepublishOffer`), so the hub and the «Mis locales» card cannot
 * disagree. The server stays the authority on eligibility: this only decides
 * whether to SHOW the button.
 */

import type { PublicationStatusEnum } from '@repo/schemas';
import {
    resolvePropertyCardActions,
    resolveRepublishOffer
} from '@/lib/host/property-card-actions';
import type { PublishAffordance } from '@/lib/publish/subscribe-button';

/** What the hub renders next to the meter. */
export type ListingHubPublishOffer =
    | { readonly kind: 'none' }
    | { readonly kind: 'publish'; readonly affordance: PublishAffordance }
    | { readonly kind: 'republish'; readonly affordance: PublishAffordance };

/**
 * Resolves the hub's publish offer.
 *
 * @param input.publicationStatus - The listing's publication status.
 * @param input.viewerOwnsListing - Whether the viewer owns the listing. Staff with
 *   `*_EDIT_ALL` reach the hub without owning it, and the server refuses them
 *   publishing (administrative action), so they are never offered the button.
 * @param input.missingSections - Sections still incomplete (the meter's `missing`).
 * @param input.readAffordance - Reads the server's publish decision; called at most once.
 * @returns `none`, or `publish` / `republish` with the affordance to gate the button.
 */
export async function resolveListingHubPublishOffer({
    publicationStatus,
    viewerOwnsListing,
    missingSections,
    readAffordance
}: {
    readonly publicationStatus: PublicationStatusEnum;
    readonly viewerOwnsListing: boolean;
    readonly missingSections: readonly string[];
    readonly readAffordance: () => Promise<PublishAffordance>;
}): Promise<ListingHubPublishOffer> {
    if (!viewerOwnsListing) return { kind: 'none' };
    const actions = resolvePropertyCardActions({ publicationStatus });
    // A draft is only offered for publishing once every section is complete.
    const offersPublish = actions.publish && missingSections.length === 0;
    if (!offersPublish && !actions.republish) return { kind: 'none' };

    const affordance = await readAffordance();
    if (offersPublish) return { kind: 'publish', affordance };
    return resolveRepublishOffer({ actions, affordance })
        ? { kind: 'republish', affordance }
        : { kind: 'none' };
}
