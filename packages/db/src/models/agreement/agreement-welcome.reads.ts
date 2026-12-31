import { sql } from 'drizzle-orm';
import type { DrizzleClient } from '../../types.ts';

/** One listing of the customer, whatever its publication status short of purged. */
export interface OwnedListingRow {
    readonly vertical: 'accommodation' | 'venue' | 'experience';
    readonly id: string;
    readonly name: string;
    readonly published: boolean;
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
                publication_status::text = 'PUBLISHED' AS published, created_at
            FROM ${sql.identifier(table)}
            WHERE owner_id = ${input.userId} AND deleted_at IS NULL
                AND publication_status::text <> 'PURGED'`
    );
    const result = await input.tx.execute<{
        vertical: OwnedListingRow['vertical'];
        id: string;
        name: string;
        published: boolean;
    }>(sql`${sql.join(branches, sql` UNION ALL `)} ORDER BY created_at DESC, id`);
    return result.rows.map(({ vertical, id, name, published }) => ({
        vertical,
        id,
        name,
        published
    }));
}
