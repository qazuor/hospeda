import type { DynamicBlockConfig } from '@repo/schemas';
import { NewsletterDynamicSourceEnum, PublicationStatusEnum } from '@repo/schemas';
import { and, eq, gte, isNull, sql } from 'drizzle-orm';
import { getDynamicListingTable } from './listing-tables.js';

/** Public-list gate: losses of coverage and archives are non-PUBLISHED states. */
export function publicListingPredicate(input: Pick<DynamicBlockConfig, 'entityType'>) {
    const table = getDynamicListingTable(input);
    return and(
        isNull(table.deletedAt),
        eq(table.publicationStatus, PublicationStatusEnum.PUBLISHED)
    );
}

/** Canonical eligibility for both candidate queries and send-time revalidation. */
export function eligibleListingPredicate(input: { readonly block: DynamicBlockConfig }) {
    const { block } = input;
    const table = getDynamicListingTable(block);
    return sql<boolean>`${and(
        publicListingPredicate(block),
        block.source === NewsletterDynamicSourceEnum.FEATURED
            ? eq(table.featuredByEntitlement, true)
            : undefined,
        block.params.destinationId
            ? eq(table.destinationId, block.params.destinationId)
            : undefined,
        block.source === NewsletterDynamicSourceEnum.TOP_RATED
            ? gte(table.reviewsCount, block.params.minReviews ?? 3)
            : undefined
    )}`;
}
