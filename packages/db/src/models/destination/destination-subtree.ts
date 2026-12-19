/**
 * @file destination-subtree.ts
 * @description The ONE SQL predicate for "this destination-id column points at
 * a destination inside the subtree of an ancestor" (HOS-3154).
 *
 * Accommodations and event locations belong to CITIES, so a department (or any
 * other non-leaf destination) has nothing pointing at it directly. Listing what
 * a department holds means listing what every destination below it holds.
 *
 * The tree is stored as materialised paths: `destinations.path_ids` is the
 * slash-joined list of the row's ANCESTOR ids, root first, and never includes
 * the row's own id (the root has `''`). A destination therefore belongs to the
 * subtree of `ancestorId` when it IS the ancestor, or when `ancestorId` appears
 * in its `path_ids`. The ids are UUIDs (fixed width, no separators inside), so a
 * plain `strpos` cannot match a fragment of another id, and no LIKE pattern
 * (with its wildcard-escaping rules) is involved.
 *
 * The predicate is a single uncorrelated `IN (SELECT ...)`: the subtree is
 * resolved inside the same statement, never as N follow-up queries.
 */

import type { AnyColumn, SQL } from 'drizzle-orm';
import { sql } from 'drizzle-orm';
import { destinations } from '../../schemas/destination/destination.dbschema.ts';

/**
 * Builds `column IN (<ids of every live destination in the subtree of ancestorId>)`.
 *
 * The ancestor itself is part of its subtree. Soft-deleted destinations are
 * not, so a listing hanging from a deleted city is not reached through its
 * department. An unknown or deleted `ancestorId` yields an empty subtree, and
 * the predicate then matches nothing.
 *
 * Inner column references are emitted as raw identifiers on a private alias:
 * Drizzle's relational query API (`findMany` with `with`) re-aliases
 * template-literal column refs to the OUTER table, which would turn the
 * subquery into nonsense (see `buildAmenityIntersectionClause` in
 * `accommodation-search-filters.ts`). The table itself is still interpolated so
 * its name comes from the schema.
 *
 * @param input - Object wrapper (RO-RO).
 * @param input.column - The destination-id column to restrict (e.g.
 *   `accommodations.destinationId`, `eventLocations.destinationId`).
 * @param input.ancestorId - UUID of the subtree root.
 * @returns The SQL predicate, ready to be AND-ed with the caller's conditions.
 */
export function buildDestinationSubtreeCondition({
    column,
    ancestorId
}: {
    readonly column: AnyColumn;
    readonly ancestorId: string;
}): SQL<unknown> {
    return sql<unknown>`${column} IN (
        SELECT "subtree_destination"."id"
        FROM ${destinations} AS "subtree_destination"
        WHERE "subtree_destination"."deleted_at" IS NULL
          AND (
            "subtree_destination"."id" = ${ancestorId}
            OR strpos("subtree_destination"."path_ids", ${ancestorId}) > 0
          )
    )`;
}
