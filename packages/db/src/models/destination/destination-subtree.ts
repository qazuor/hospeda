/**
 * @file destination-subtree.ts
 * @description The ONE SQL predicate for "this destination-id column points at
 * a PUBLIC destination inside the subtree of an ancestor" (HOS-3154).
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
 * The subtree is the PUBLIC catalog's: only `ancestorId` filters on public
 * searches use it. Every destination it walks through must clear
 * {@link DESTINATION_SUBTREE_PUBLIC_FLOOR} and not be soft-deleted:
 * - the ancestor itself (a deleted or hidden ancestor yields an empty subtree);
 * - the destination the row hangs from;
 * - every destination BETWEEN the two (a city under a hidden department is not
 *   reached through its province: the path to it goes through a destination the
 *   public cannot see).
 * Destinations ABOVE the ancestor do not matter.
 *
 * The predicate is a single `IN (SELECT ...)`: the subtree is resolved inside
 * the same statement, never as N follow-up queries.
 */

import { LifecycleStatusEnum, ModerationStatusEnum, VisibilityEnum } from '@repo/schemas';
import type { AnyColumn, SQL } from 'drizzle-orm';
import { sql } from 'drizzle-orm';
import { destinations } from '../../schemas/destination/destination.dbschema.ts';

/**
 * The column values a destination must hold, together, to be public. The same
 * three values as `PUBLIC_READ_FLOOR` in `@repo/service-core`
 * (`services/moderation/public-read-floor.ts`, HOS-374 §7.6.1), which `@repo/db`
 * cannot import; a parity test in service-core keeps the two equal.
 */
export const DESTINATION_SUBTREE_PUBLIC_FLOOR = {
    moderationState: ModerationStatusEnum.APPROVED,
    visibility: VisibilityEnum.PUBLIC,
    lifecycleState: LifecycleStatusEnum.ACTIVE
} as const;

/**
 * `<alias>` is live and clears the public floor. The alias is one of this
 * file's fixed identifiers, never caller input.
 */
function isPublicDestination(alias: string): SQL<unknown> {
    const a = sql.raw(`"${alias}"`);
    return sql<unknown>`(${a}."deleted_at" IS NULL
        AND ${a}."visibility" = ${DESTINATION_SUBTREE_PUBLIC_FLOOR.visibility}
        AND ${a}."lifecycle_state" = ${DESTINATION_SUBTREE_PUBLIC_FLOOR.lifecycleState}
        AND ${a}."moderation_state" = ${DESTINATION_SUBTREE_PUBLIC_FLOOR.moderationState})`;
}

/**
 * Builds "the `destinations` row being read is PUBLIC, and so is every
 * destination above it" (HOS-3169).
 *
 * A destination the public can see is live, clears
 * {@link DESTINATION_SUBTREE_PUBLIC_FLOOR}, AND has no hidden ancestor: a city
 * under a hidden department is not public, and serving it would also leak the
 * hidden department's slug and id through its `path` / `pathIds`.
 *
 * Unlike {@link buildDestinationSubtreeCondition}, which only looks between a
 * subtree root and its rows, this predicate walks the WHOLE ancestor chain
 * (`path_ids` holds every ancestor id, root first). It references the outer
 * `destinations` table directly, so it is meant for plain `select().from(destinations)`
 * queries (the destination model's `findAll`, `count` and hierarchy reads),
 * never for Drizzle's relational query API.
 *
 * The ancestors are looked up by primary key: `path_ids` is split on `/` into
 * its ids (`array_remove` drops the empty token of a root's `''`, so the
 * `uuid[]` cast never sees it) and matched with `id = ANY(...)`. That is one PK
 * probe per ancestor, O(depth) per row, instead of scanning every destination
 * with `strpos` for each row read (O(N²)).
 *
 * @returns The SQL predicate, ready to be AND-ed with the caller's conditions.
 */
export function buildPublicDestinationCondition(): SQL<unknown> {
    return sql<unknown>`(${destinations.deletedAt} IS NULL
        AND ${destinations.visibility} = ${DESTINATION_SUBTREE_PUBLIC_FLOOR.visibility}
        AND ${destinations.lifecycleState} = ${DESTINATION_SUBTREE_PUBLIC_FLOOR.lifecycleState}
        AND ${destinations.moderationState} = ${DESTINATION_SUBTREE_PUBLIC_FLOOR.moderationState}
        AND NOT EXISTS (
            SELECT 1 FROM ${destinations} AS "ancestry_destination"
            WHERE "ancestry_destination"."id" = ANY(
                array_remove(string_to_array(${destinations.pathIds}, '/'), '')::uuid[]
            )
              AND NOT ${isPublicDestination('ancestry_destination')}
        ))`;
}

/**
 * Builds `column IN (<ids of every public destination in the public subtree of ancestorId>)`.
 *
 * The ancestor itself is part of its subtree. An unknown, deleted or non-public
 * `ancestorId` yields an empty subtree, and the predicate then matches nothing.
 * See the file header for the full rule.
 *
 * Inner column references are emitted as raw identifiers on private aliases:
 * Drizzle's relational query API (`findMany` with `with`) re-aliases
 * template-literal column refs to the OUTER table, which would turn the
 * subquery into nonsense (see `buildAmenityIntersectionClause`). The table
 * itself is still interpolated so its name comes from the schema.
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
        WHERE ${isPublicDestination('subtree_destination')}
          AND (
            "subtree_destination"."id" = ${ancestorId}
            OR strpos("subtree_destination"."path_ids", ${ancestorId}) > 0
          )
          AND EXISTS (
            SELECT 1 FROM ${destinations} AS "subtree_root"
            WHERE "subtree_root"."id" = ${ancestorId}
              AND ${isPublicDestination('subtree_root')}
          )
          AND NOT EXISTS (
            SELECT 1 FROM ${destinations} AS "subtree_between"
            WHERE strpos("subtree_destination"."path_ids", "subtree_between"."id"::text) > 0
              AND strpos("subtree_between"."path_ids", ${ancestorId}) > 0
              AND NOT ${isPublicDestination('subtree_between')}
          )
    )`;
}
