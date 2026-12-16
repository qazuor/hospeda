import { type DynamicBlockConfig, NewsletterDynamicEntityTypeEnum } from '@repo/schemas';
import { eligibleListingPredicate } from './eligible-listing.predicate.js';

/** Accommodation-only entry point for consumers of the original predicate. */
export function eligibleAccommodationPredicate({ block }: { readonly block: DynamicBlockConfig }) {
    return eligibleListingPredicate({
        block: { ...block, entityType: NewsletterDynamicEntityTypeEnum.ACCOMMODATION }
    });
}
