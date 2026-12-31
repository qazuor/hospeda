import { sql } from 'drizzle-orm';
import type { DrizzleClient } from '../../types.ts';

/** One listing of the customer, whatever its publication status short of purged. */
export interface OwnedListingRow {
    readonly vertical: 'accommodation' | 'venue' | 'experience';
    readonly id: string;
    readonly name: string;
    readonly published: boolean;
    /** A real draft: not one archived, moderated or taken down by billing. */
    readonly draft: boolean;
    /** It comes back on its own with coverage, so it asks for nothing. */
    readonly unpublishedByBilling: boolean;
}

const LISTING_TABLES = {
    accommodation: 'accommodations',
    venue: 'venues',
    experience: 'experiences'
} as const;

/** The customer's listings across the three listing tables, newest first. A plain read. */
export async function readOwnedListings(input: {
    readonly userId: string;
    readonly tx: DrizzleClient;
}): Promise<readonly OwnedListingRow[]> {
    const branches = Object.entries(LISTING_TABLES).map(
        ([vertical, table]) => sql`SELECT ${vertical}::text AS vertical, id::text AS id, name,
                publication_status::text = 'PUBLISHED' AS published,
                publication_status::text = 'DRAFT' AS draft,
                publication_status::text = 'UNPUBLISHED_BY_BILLING' AS unpublished_by_billing,
                created_at
            FROM ${sql.identifier(table)}
            WHERE owner_id = ${input.userId} AND deleted_at IS NULL
                AND publication_status::text <> 'PURGED'`
    );
    const result = await input.tx.execute<{
        vertical: OwnedListingRow['vertical'];
        id: string;
        name: string;
        published: boolean;
        draft: boolean;
        unpublished_by_billing: boolean;
    }>(sql`${sql.join(branches, sql` UNION ALL `)} ORDER BY created_at DESC, id`);
    return result.rows.map((row) => ({
        vertical: row.vertical,
        id: row.id,
        name: row.name,
        published: row.published,
        draft: row.draft,
        unpublishedByBilling: row.unpublished_by_billing
    }));
}
