/** State grouping shared by all three owner listing indexes (D6, HOS-2626). */
import { PublicationStatusEnum } from '@repo/schemas';

/** Stable display order, independent of the order returned by the API. */
export const OWNER_LISTING_BUCKETS = [
    'published',
    'unpublished',
    'moderated',
    'drafts',
    'archived',
    'deleted'
] as const;
/** One owner-list section. */
export type OwnerListingBucket = (typeof OWNER_LISTING_BUCKETS)[number];
/** The only field the grouping reads: the listing's publication status. */
export interface OwnerListingState {
    readonly publicationStatus: PublicationStatusEnum;
}

/** Consistent pill state: the publication status itself (moderation is `MODERATED`). */
export function resolveOwnerListingDisplayStatus({
    listing
}: {
    readonly listing: OwnerListingState;
}): PublicationStatusEnum {
    return listing.publicationStatus;
}

/** Bucket of each publication status. */
const BUCKET_BY_STATUS: Readonly<Record<PublicationStatusEnum, OwnerListingBucket>> = {
    [PublicationStatusEnum.PUBLISHED]: 'published',
    // Taken down by the system (coverage lost or over the cap): not a draft.
    [PublicationStatusEnum.UNPUBLISHED_BY_BILLING]: 'unpublished',
    [PublicationStatusEnum.MODERATED]: 'moderated',
    [PublicationStatusEnum.DRAFT]: 'drafts',
    [PublicationStatusEnum.ARCHIVED]: 'archived',
    [PublicationStatusEnum.PURGED]: 'deleted'
};

/** Resolve the bucket of one listing from its publication status. */
export function resolveOwnerListingBucket({
    listing
}: {
    readonly listing: OwnerListingState;
}): OwnerListingBucket {
    return BUCKET_BY_STATUS[resolveOwnerListingDisplayStatus({ listing })];
}

/** Group only the supplied rows (one page for accommodations), preserving their order. */
export function bucketOwnerListings<T extends OwnerListingState>({
    listings
}: {
    readonly listings: readonly T[];
}): Readonly<Record<OwnerListingBucket, readonly T[]>> {
    const buckets: Record<OwnerListingBucket, T[]> = {
        published: [],
        unpublished: [],
        moderated: [],
        drafts: [],
        archived: [],
        deleted: []
    };
    for (const listing of listings) buckets[resolveOwnerListingBucket({ listing })].push(listing);
    return buckets;
}
