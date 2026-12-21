import { PublicationStatusEnum } from '@repo/schemas';
import { and, desc, eq, isNull, ne, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';

/** A destination ranking, or recommendations scoped to a source listing's type. */
export type ListingDiscoveryQuery = {
    readonly destinationId: string;
    readonly limit: number;
    readonly source?: { readonly id: string; readonly type: string };
};

/** Builds the public filter and rating order shared by venues and experiences. */
export function buildListingDiscoveryQuery({
    columns,
    query: { destinationId, limit, source },
    destinationMatch
}: {
    readonly columns: Readonly<
        Record<
            | 'destinationId'
            | 'id'
            | 'type'
            | 'publicationStatus'
            | 'deletedAt'
            | 'averageRating'
            | 'reviewsCount',
            PgColumn
        >
    >;
    readonly query: ListingDiscoveryQuery;
    /**
     * Replaces the default `destinationId = X` match. Experiences pass an
     * `EXISTS` over their destination join table so additional destinations
     * count too (HOS-2640).
     */
    readonly destinationMatch?: SQL;
}) {
    return {
        where: and(
            destinationMatch ?? eq(columns.destinationId, destinationId),
            eq(columns.publicationStatus, PublicationStatusEnum.PUBLISHED),
            isNull(columns.deletedAt),
            source ? eq(columns.type, source.type) : undefined,
            source ? ne(columns.id, source.id) : undefined
        ),
        // The stored aggregates count active, approved, non-deleted reviews only.
        // As in accommodation, there is no minimum review count or rating.
        orderBy: source
            ? [desc(columns.averageRating), columns.id]
            : [desc(columns.averageRating), desc(columns.reviewsCount), columns.id],
        limit,
        with: { destination: true } as const
    };
}
