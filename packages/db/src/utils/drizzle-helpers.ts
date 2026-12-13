import { MARKET_TIMEZONE } from '@repo/utils';
import {
    and,
    asc,
    desc,
    eq,
    gte,
    inArray,
    isNull,
    lt,
    lte,
    or,
    type SQL,
    type SQLWrapper,
    sql,
    type Table
} from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { DbError } from './error.ts';
import { dbLogger } from './logger.ts';

/**
 * Escapes PostgreSQL LIKE/ILIKE wildcard metacharacters in a user-provided search term.
 *
 * PostgreSQL LIKE uses three metacharacters:
 * - `%` matches zero or more characters
 * - `_` matches exactly one character
 * - `\` is the default escape character
 *
 * This function escapes all three so the term is matched literally.
 * The backslash MUST be escaped first to avoid double-escaping.
 *
 * @param term - Raw user-provided search term
 * @returns Escaped term safe for interpolation into a LIKE/ILIKE pattern
 *
 * @example
 * ```ts
 * escapeLikePattern('10%')      // '10\\%'
 * escapeLikePattern('test_data') // 'test\\_data'
 * escapeLikePattern('C:\\Users') // 'C:\\\\Users'
 * escapeLikePattern('normal')    // 'normal' (unchanged)
 * ```
 */
export function escapeLikePattern(term: string): string {
    return term
        .replace(/\\/g, '\\\\') // Escape backslash FIRST (order matters)
        .replace(/%/g, '\\%') // Escape percent
        .replace(/_/g, '\\_'); // Escape underscore
}

/**
 * Safe wrapper around Drizzle's `ilike()` that automatically escapes LIKE
 * wildcard metacharacters (`%`, `_`, `\`) in user-provided search terms AND
 * folds accents on both sides of the comparison.
 *
 * Equivalent to: `unaccent(column::text) ILIKE unaccent(\`%${escapeLikePattern(term)}%\`)`
 *
 * Always use this instead of raw `ilike()` to prevent LIKE wildcard injection.
 * The only place that should import `ilike` directly from `drizzle-orm` is this file.
 *
 * ## Why `unaccent()` on BOTH sides
 *
 * `ILIKE` is case-insensitive but ACCENT-SENSITIVE: `'Colón' ILIKE '%Colon%'`
 * is false. That made 6 of the 22 catalog cities unreachable from the
 * accommodation sign-up city picker whenever a host typed them without
 * accents — and City is a required field, so the sign-up could not be
 * completed at all (H-136, smoke agosto 2026).
 *
 * Folding only the query would fix that single direction and leave the mirror
 * case broken: a row stored WITHOUT an accent would still be missed by a user
 * who types it WITH one. Both sides are folded so the comparison is symmetric.
 *
 * ## Cost
 *
 * None that is measurable here. Every `safeIlike` call already emits a
 * `%term%` pattern, which no B-tree index can serve, and the database has no
 * trigram (`pg_trgm`) index on any column — verified against production on
 * 2026-08-15. These scans were sequential before this change and remain
 * sequential after it; `unaccent()` adds a per-row function call and defeats
 * no index, because there is no index to defeat. Should a trigram index ever
 * be introduced, it must be declared over `unaccent(column)` to stay usable.
 *
 * `unaccent()` is `STABLE`, not `IMMUTABLE`, which is fine inside a `WHERE`
 * clause but means it cannot be indexed or used in a generated column without
 * an `IMMUTABLE` wrapper.
 *
 * The `::text` cast keeps the call resolvable for `varchar` columns and for
 * any non-`text` column a caller may pass, since `unaccent()` is declared over
 * `text` only.
 *
 * The extension is created by
 * `packages/db/src/migrations/extras/035-unaccent.extension.sql`.
 *
 * @param column - Drizzle column reference
 * @param term - Raw user-provided search term (will be escaped and wrapped with %)
 * @returns SQL condition for use in WHERE clauses
 *
 * @example
 * ```ts
 * // Before:
 * ilike(users.name, `%${escapeLikePattern(q)}%`)
 *
 * // After:
 * safeIlike(users.name, q)   // 'Colon' now matches 'Colón', and vice versa
 * ```
 */
export function safeIlike(column: PgColumn, term: string): SQL {
    const pattern = `%${escapeLikePattern(term)}%`;
    return sql`unaccent(${column}::text) ILIKE unaccent(${pattern}::text)`;
}

/**
 * Operator suffix convention for where clause values.
 * Keys ending with these suffixes trigger special operators instead of eq().
 *
 * - `_like` suffix: Uses ilike (case-insensitive LIKE with % wildcards)
 *   Example: `{ name_like: 'hotel' }` generates `WHERE name ILIKE '%hotel%'`
 * - `_gte` suffix: Uses >= comparison
 *   Example: `{ price_gte: 100 }` generates `WHERE price >= 100`
 * - `_lt` suffix: Uses < comparison
 *   Example: `{ price_lt: 500 }` generates `WHERE price < 500`
 * - `_lte` suffix: Uses <= comparison
 *   Example: `{ price_lte: 500 }` generates `WHERE price <= 500`
 */

/**
 * Determines whether a Drizzle column is a native array-typed column
 * (e.g. `text('tags').array()`), as opposed to a scalar column that
 * happens to receive an array of candidate values for an `IN` filter.
 *
 * Drizzle sets `dataType: 'array'` on `PgArray` columns (see `PgArrayBuilder`
 * in `drizzle-orm/pg-core`). Scalar columns (`uuid`, `varchar`, `integer`, etc.)
 * always have a different `dataType` (`'string'`, `'number'`, `'uuid'`, ...).
 *
 * @param column - Drizzle column reference
 * @returns `true` if the column itself stores an array value (e.g. `text[]`)
 */
function isArrayColumn(column: PgColumn): boolean {
    return column.dataType === 'array';
}

/**
 * Builds a WHERE clause for Drizzle ORM from a plain object.
 *
 * Supports:
 * - Direct equality: `{ column: value }` -> `WHERE column = value`
 * - Null check: `{ column: null }` -> `WHERE column IS NULL`
 * - Case-insensitive search: `{ column_like: 'text' }` -> `WHERE column ILIKE '%text%'`
 * - Greater than or equal: `{ column_gte: value }` -> `WHERE column >= value`
 * - Less than: `{ column_lt: value }` -> `WHERE column < value`
 * - Less than or equal: `{ column_lte: value }` -> `WHERE column <= value`
 * - Membership: `{ column: [v1, v2] }` -> `WHERE column IN (v1, v2)`, but ONLY when
 *   `column` is a scalar column. Native array-typed columns (e.g. `text[]`) keep the
 *   existing `eq()` full-array equality comparison instead of switching to `IN`.
 *
 * @param where - Filter object with key-value pairs
 * @param table - Drizzle table schema object
 * @returns SQL clause for Drizzle .where(), or undefined if no filters
 */
export function buildWhereClause(where: Record<string, unknown>, table: Table): SQL | undefined {
    if (typeof table !== 'object' || table === null) return undefined;
    const tableRecord = table as unknown as Record<string, unknown>;
    const unknownKeys: string[] = [];

    const clauses = Object.entries(where)
        .filter(([_, value]) => value !== undefined)
        .map(([key, value]) => {
            // Handle _like suffix for ilike queries
            if (key.endsWith('_like') && typeof value === 'string') {
                const columnName = key.slice(0, -5);
                if (Object.hasOwn(tableRecord, columnName)) {
                    const column = tableRecord[columnName] as SQLWrapper;
                    return safeIlike(column as PgColumn, value);
                }
                unknownKeys.push(key);
                return undefined;
            }

            // Handle _gte suffix for >= comparisons
            if (key.endsWith('_gte')) {
                const columnName = key.slice(0, -4);
                if (Object.hasOwn(tableRecord, columnName)) {
                    const column = tableRecord[columnName] as PgColumn;
                    return gte(column, value);
                }
                unknownKeys.push(key);
                return undefined;
            }

            // Handle _lt suffix for < comparisons (exclusive upper bound; HOS-2371)
            if (key.endsWith('_lt')) {
                const columnName = key.slice(0, -3);
                if (Object.hasOwn(tableRecord, columnName)) {
                    const column = tableRecord[columnName] as PgColumn;
                    return lt(column, value);
                }
                unknownKeys.push(key);
                return undefined;
            }

            // Handle _lte suffix for <= comparisons
            if (key.endsWith('_lte')) {
                const columnName = key.slice(0, -4);
                if (Object.hasOwn(tableRecord, columnName)) {
                    const column = tableRecord[columnName] as PgColumn;
                    return lte(column, value);
                }
                unknownKeys.push(key);
                return undefined;
            }

            if (Object.hasOwn(tableRecord, key)) {
                const column = tableRecord[key] as SQLWrapper;
                if (value === null) {
                    return isNull(column);
                }
                if (
                    typeof value === 'object' &&
                    !Array.isArray(value) &&
                    !(value instanceof Date)
                ) {
                    throw new DbError(
                        'unknown',
                        'buildWhereClause',
                        { key, value },
                        `buildWhereClause: value for key "${key}" is a plain object. Use ilike()/eq() directly via additionalConditions instead of passing objects in the where clause.`
                    );
                }
                if (Array.isArray(value)) {
                    const scalarColumn = column as PgColumn;
                    if (!isArrayColumn(scalarColumn)) {
                        // Scalar column + array value: this is a membership filter
                        // (e.g. `{ id: [uuid, uuid] }`), NOT an equality comparison.
                        // `eq(scalarColumn, array)` would emit invalid SQL against
                        // Postgres (e.g. `uuid = uuid[]`).
                        return inArray(scalarColumn, value);
                    }
                    // Array-typed column (e.g. `text[]`): fall through to eq() below,
                    // which performs full-array equality comparison. This is the
                    // correct, unchanged behavior for columns like
                    // `applicableVerticals text[]`.
                }
                return eq(column, value);
            }
            unknownKeys.push(key);
            return undefined;
        })
        .filter(Boolean);

    if (unknownKeys.length > 0) {
        const tableName =
            (table as unknown as Record<symbol, string>)[Symbol.for('drizzle:Name')] ?? 'unknown';
        for (const key of unknownKeys) {
            dbLogger.warn(
                { key, tableName },
                'buildWhereClause: key does not match any table column, skipping'
            );
        }
    }

    if (clauses.length === 0 && Object.keys(where).length > 0) {
        throw new DbError(
            'unknown',
            'buildWhereClause',
            where,
            `All ${Object.keys(where).length} key(s) in where clause were unknown columns — likely a programming error. Keys: ${Object.keys(where).join(', ')}`
        );
    }

    if (clauses.length === 0) return undefined;
    if (clauses.length === 1) return clauses[0];
    return and(...clauses);
}

/**
 * Builds an ORDER BY clause for Drizzle ORM.
 *
 * @param sortBy - Column name to sort by
 * @param sortOrder - Sort direction ('asc' or 'desc'), defaults to 'asc'
 * @param table - Drizzle table schema object
 * @param nullsLast - When true, NULLs sort last in BOTH directions. Postgres
 *   puts NULLs FIRST under `DESC` by default, so without it a nullable column
 *   meaning "no value" (an experience price "a consultar", HOS-1943) would head
 *   a descending sort. Defaults to false, which keeps Postgres' default.
 * @returns SQL order clause for Drizzle .orderBy(), or undefined if invalid
 */
export function buildOrderByClause(
    sortBy: string,
    table: Table,
    sortOrder: 'asc' | 'desc' = 'asc',
    nullsLast = false
): SQL | undefined {
    if (typeof table !== 'object' || table === null) return undefined;
    const tableRecord = table as unknown as Record<string, unknown>;

    if (!Object.hasOwn(tableRecord, sortBy)) {
        return undefined;
    }

    const column = tableRecord[sortBy] as PgColumn;
    if (nullsLast) {
        return sortOrder === 'desc'
            ? sql`${column} desc nulls last`
            : sql`${column} asc nulls last`;
    }
    return sortOrder === 'desc' ? desc(column) : asc(column);
}

/**
 * Builds an OR search condition across multiple columns using ILIKE.
 *
 * @param term - The search term to match
 * @param columns - Array of column names to search across
 * @param table - Drizzle table schema object
 * @returns SQL OR clause, or undefined if no valid columns found
 */
export function buildSearchCondition(
    term: string,
    columns: readonly string[],
    table: Table
): SQL | undefined {
    if (!term || term.trim().length === 0) return undefined;
    if (typeof table !== 'object' || table === null) return undefined;

    const tableRecord = table as unknown as Record<string, unknown>;
    const trimmedTerm = term.trim();

    const conditions = columns
        .filter((col) => Object.hasOwn(tableRecord, col))
        .map((col) => {
            const column = tableRecord[col] as PgColumn;
            return safeIlike(column, trimmedTerm);
        });

    if (conditions.length === 0) return undefined;
    if (conditions.length === 1) return conditions[0];
    return or(...conditions);
}

/**
 * The market timezone as a SQL *literal*, for use inside `AT TIME ZONE`.
 *
 * ## Why this is not just `${MARKET_TIMEZONE}`
 *
 * Interpolating the constant into a `sql` template binds it as a PARAMETER, and
 * a daily-series query names the same conversion twice — once in the `SELECT`
 * and once in the `GROUP BY`. Drizzle numbers those independently, so Postgres
 * receives `AT TIME ZONE $1` in one and `AT TIME ZONE $4` in the other. It
 * compares grouping expressions **syntactically**, decides the two are
 * different, and rejects the whole query:
 *
 * ```
 * ERROR: column "entity_views.viewed_at" must appear in the GROUP BY clause
 * ```
 *
 * Emitting the zone as a literal makes both sides byte-identical, so the
 * expressions match and the query runs. This is safe from injection by
 * construction: `MARKET_TIMEZONE` is a compile-time constant of ours, never
 * user input — the escape hatch is deliberately NOT parameterised on an
 * argument, so no caller can route a value through it.
 *
 * Found the hard way (HOS-1169): unit tests that mock `execute` assert the SQL
 * that gets BUILT, never the SQL Postgres ACCEPTS, so this shipped green.
 *
 * ## Why a function and not a `const`
 *
 * A module-level `const` would call `sql.raw()` at IMPORT time. Several suites
 * in `apps/api` replace the whole `drizzle-orm` module with `vi.mock`, and that
 * mock does not export `sql` — so merely importing anything from
 * `@repo/db/utils` threw before a single test ran:
 *
 * ```
 * [vitest] No "sql" export is defined on the "drizzle-orm" mock
 * ```
 *
 * Deferring the call into a function means an importer that never builds a
 * query never touches `sql`. Calling it twice in one statement is fine, and is
 * in fact the normal case: the two `SQL` objects differ by identity but carry
 * identical raw text, which is what Postgres compares.
 *
 * @returns The market timezone as a raw SQL literal, e.g. `'America/Argentina/Buenos_Aires'`.
 */
export function marketTimezoneSql(): SQL {
    return sql.raw(`'${MARKET_TIMEZONE}'`);
}
