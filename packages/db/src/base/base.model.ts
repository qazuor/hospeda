import type { PaginatedListOptions } from '@repo/schemas';
import type { SQL, Table } from 'drizzle-orm';
import { and, count, desc, getTableColumns, inArray, sql } from 'drizzle-orm';
import { getDb, withTransaction } from '../client.ts';
import type { BaseModel, DrizzleClient } from '../types.ts';
import { buildOrderByClause, buildWhereClause } from '../utils/drizzle-helpers.ts';
import { DbError } from '../utils/error.ts';
import { buildMergeSetClause } from '../utils/jsonb-merge.ts';
import { dbLogger, logError, logQuery } from '../utils/logger.ts';
import { warnUnknownRelationKeys } from '../utils/relations-validator.ts';
import { type FindAllRowsInput, selectAllRows } from './find-all-rows.ts';

/**
 * Maximum allowed page size to prevent memory issues with large datasets
 */
const MAX_PAGE_SIZE = 200;

/**
 * Default page size when pagination is not explicitly provided
 */
const DEFAULT_PAGE_SIZE = 20;

/**
 * Transforms relations config to Drizzle ORM syntax.
 * Converts { sponsorship: { sponsor: true } } to { sponsorship: { with: { sponsor: true } } }
 *
 * Exported so model overrides that query Drizzle directly (e.g. the event
 * `startDate` sort branch) keep nested relations instead of flattening them
 * to booleans (HOS-3140).
 *
 * @param relations - Relations config, booleans or nested objects.
 * @param depth - Current recursion depth (internal).
 * @returns The Drizzle `with` object.
 */
export function transformRelationsForDrizzle(
    relations: Record<string, boolean | Record<string, unknown>>,
    depth = 0
): Record<string, boolean | { with: Record<string, unknown> }> {
    const MAX_DEPTH = 5;
    if (depth >= MAX_DEPTH) {
        dbLogger.warn(
            { depth, MAX_DEPTH },
            'transformRelationsForDrizzle: MAX_DEPTH reached, truncating nested relations'
        );
        return {};
    }

    const transformed: Record<string, boolean | { with: Record<string, unknown> }> = {};

    for (const [key, value] of Object.entries(relations)) {
        if (typeof value === 'boolean') {
            transformed[key] = value;
        } else if (typeof value === 'object' && value !== null) {
            transformed[key] = {
                with: transformRelationsForDrizzle(
                    value as Record<string, boolean | Record<string, unknown>>,
                    depth + 1
                )
            };
        }
    }

    return transformed;
}

/**
 * Abstract base class for all database models.
 * Provides standardized CRUD, soft/hard delete, restore, and relation methods with logging and error handling.
 * Extend this class for each domain model and provide the required schema/table and entity name.
 *
 * ## Error contract: every caught failure keeps its `cause` (HOS-1174)
 *
 * Every `DbError` thrown from a `catch` block here passes the caught error as
 * its `cause`. This is load-bearing, not cosmetic: Drizzle wraps a query
 * failure in an error whose `message` is only `"Failed query: <SQL>\nparams:
 * <...>"`, while the PostgreSQL SQLSTATE (`23505` for a unique violation,
 * `23503` for a foreign key), the offending `constraint`, `table` and `column`
 * live one level down on `error.cause`, on the pg driver's own error. Copying
 * only `err.message` — which is what every site here used to do — destroyed
 * that chain at the model boundary for EVERY entity in the repo, so no caller
 * could tell a unique-constraint conflict (a 409) from a genuine backend
 * failure (a 500), in violation of `apps/api/docs/error-contract.md`.
 *
 * The only call sites that legitimately omit a `cause` are the pre-flight
 * guards (empty `where`, missing `deletedAt` column): they reject a CALLER
 * mistake before any query runs, so there is no driver error to attach. A
 * static guard in `test/models/base.model.error-cause.test.ts` freezes that
 * set, so a new catch-site cannot silently go back to dropping the cause.
 *
 * @template T - The entity type managed by the model
 */
export abstract class BaseModelImpl<T extends Record<string, unknown>> implements BaseModel<T> {
    /**
     * The table/schema object (Drizzle table)
     */
    protected abstract table: Table;
    /**
     * The entity name (for logging and error context)
     */
    public abstract entityName: string;

    /**
     * Get the table name for dynamic relation queries
     * This is required for the generic findAllWithRelations implementation
     */
    protected abstract getTableName(): string;

    /**
     * List of valid relation key names that this model's findWithRelations supports.
     * Subclasses MUST override this with their actual supported relation keys.
     * Used by warnUnknownRelationKeys to warn on unknown keys in findWithRelations calls.
     */
    protected readonly validRelationKeys: ReadonlyArray<string> = [];

    /**
     * JSONB columns that receive shallow-merge semantics on `update()` instead of
     * wholesale replacement.
     *
     * When a subclass declares column names here (using camelCase Drizzle property keys,
     * e.g. `['media']`), any `update()` call whose patch includes one of those keys will:
     *   1. Open a transaction (reusing the caller's `tx` via `withTransaction`).
     *   2. Issue `SELECT id FROM <table> WHERE <where> FOR UPDATE` to acquire a pessimistic
     *      row lock and verify the row exists.
     *   3. Replace the JSONB assignment with `existing_col || patch_value::jsonb` so that
     *      keys present in the existing object but absent from the patch are preserved.
     *
     * Semantics: **shallow merge only** — nested objects at the same key are replaced, not
     * recursively merged. Example: `{ a: { x: 1 } }` merged with `{ a: { y: 2 } }` yields
     * `{ a: { y: 2 } }`, NOT `{ a: { x: 1, y: 2 } }`.
     *
     * Default is empty (no columns), which means the current plain-replacement behavior is
     * preserved with zero overhead for models that do not opt in.
     *
     * Subclasses that store user-uploaded media metadata in a JSONB column should override
     * this to prevent a partial write from clobbering sibling keys written by a concurrent
     * request (GAP-078-186, GAP-078-198).
     *
     * @example
     * ```ts
     * // In a subclass that has a `media` JSONB column:
     * protected override readonly mergeableJsonbColumns = ['media'] as const;
     * ```
     */
    protected readonly mergeableJsonbColumns: readonly string[] = [];

    /**
     * Nullable columns (camelCase Drizzle keys) whose NULL means "no value" and
     * must sort LAST in both directions when used as `sortBy`.
     *
     * Postgres puts NULLs first under `DESC`, so without this a listing with no
     * price would head a "most expensive first" sort. Default is empty, which
     * keeps Postgres' own NULL placement for every model that does not opt in.
     *
     * @example
     * ```ts
     * protected override readonly nullsLastSortColumns = ['priceFrom'] as const;
     * ```
     */
    protected readonly nullsLastSortColumns: readonly string[] = [];

    /**
     * Column a `featuredFirst` list pins first, descending (HOS-1718 c4). `null`
     * (the default) ignores `featuredFirst`: only listing models opt in.
     */
    protected readonly featuredFirstColumn: string | null = null;

    /**
     * Whether {@link restore} keeps the row's `lifecycleState` instead of
     * resetting it to `ACTIVE`. Only meaningful on tables with that column.
     *
     * - `false` (the default) keeps SPEC-063-gaps T-001 / GAP-063-022: content
     *   (sponsorships, owner promotions, reviews, listings, ...) that was
     *   archived and then soft-deleted must come back ACTIVE. Otherwise the
     *   admin sees "restored" while the row stays hidden from every
     *   ACTIVE-only public read.
     * - `true` is for catalogs and tags (HOS-2366, AC-3.5 of HOS-2336). There an
     *   INACTIVE row was deactivated on purpose, so it is no longer assignable.
     *   A delete + restore must not quietly make it assignable again. Tags opt
     *   in for every tag type (SYSTEM, INTERNAL and personal USER tags with an
     *   `ownerId`), not only for the ones an admin manages.
     *
     * The set of models that opt in is frozen by
     * `test/models/restore-keeps-lifecycle.guard.test.ts` (owner decision
     * 2026-11-19).
     *
     * @example
     * ```ts
     * protected override readonly restoreKeepsLifecycleState = true;
     * ```
     */
    protected readonly restoreKeepsLifecycleState: boolean = false;

    /**
     * Returns the provided tx if available, otherwise returns the default db connection from getDb().
     * Safe to call with undefined.
     */
    protected getClient(tx?: DrizzleClient): DrizzleClient {
        return tx ?? getDb();
    }

    /**
     * Returns the Drizzle table schema for this model.
     * Used by the service layer to build search conditions against table columns.
     */
    public getTable(): Table {
        return this.table;
    }

    /**
     * Reads every matching row in one query, or throws DbError if the bound is exceeded.
     * This does not run subclass findAll overrides; supply any soft-delete filter explicitly.
     */
    findAllRows(input: FindAllRowsInput): Promise<T[]> {
        return selectAllRows<T>({
            input,
            table: this.table,
            entity: this.entityName,
            getClient: () => this.getClient(input.tx),
            nullsLastSortColumns: this.nullsLastSortColumns
        });
    }

    /**
     * Finds entities matching a where clause with mandatory pagination.
     *
     * Pagination is ALWAYS applied to prevent unbounded queries:
     * - If no pagination options are provided, defaults to page=1, pageSize=DEFAULT_PAGE_SIZE
     * - pageSize is capped at MAX_PAGE_SIZE (200) to prevent memory issues
     *
     * @param where - The filter object to apply.
     * @param options - Optional pagination parameters: `{ page, pageSize }`. `includeDeleted` is
     *   accepted here as a passthrough option only — this base implementation does not act on it
     *   (it has no `deletedAt` column awareness). Subclasses whose table has a `deletedAt` column
     *   and default their read paths to excluding soft-deleted rows (e.g. `EventModel`, `PostModel`
     *   — HOS-274) read this flag to opt back in (e.g. for admin trash/restore views).
     * @param additionalConditions - Optional extra SQL conditions to combine with the where clause.
     * @param tx - Optional transaction client.
     * @returns A promise resolving to an object containing the `items` array and `total` count.
     */
    async findAll(
        where: Record<string, unknown>,
        options?: {
            page?: number;
            pageSize?: number;
            sortBy?: string;
            sortOrder?: 'asc' | 'desc';
            /**
             * Deterministic tie-break column, always ascending. Applied after `sortBy`
             * so rows with equal sort values keep a stable order across pages (HOS-2068).
             * Ignored when `sortBy` is absent.
             */
            thenSortBy?: string;
            includeDeleted?: boolean;
        },
        additionalConditions?: SQL[],
        tx?: DrizzleClient
    ): Promise<{ items: T[]; total: number }> {
        const db = this.getClient(tx);
        const safeWhere = where ?? {};

        // Always apply pagination - default to page 1 with DEFAULT_PAGE_SIZE
        const page = options?.page ?? 1;
        // Cap pageSize at MAX_PAGE_SIZE to prevent memory issues
        const requestedPageSize = options?.pageSize ?? DEFAULT_PAGE_SIZE;
        const pageSize = Math.min(requestedPageSize, MAX_PAGE_SIZE);

        const logContext = { where: safeWhere, page, pageSize, requestedPageSize };

        try {
            const baseWhereClause = buildWhereClause(safeWhere, this.table);
            const offset = (page - 1) * pageSize;

            // Combine base where clause with any additional SQL conditions
            const allConditions: SQL[] = [];
            if (baseWhereClause) allConditions.push(baseWhereClause);
            if (additionalConditions) allConditions.push(...additionalConditions);

            const finalWhereClause =
                allConditions.length === 0
                    ? undefined
                    : allConditions.length === 1
                      ? allConditions[0]
                      : and(...allConditions);

            // Build orderBy clause if sorting is requested
            const orderClause = options?.sortBy
                ? buildOrderByClause(
                      options.sortBy,
                      this.table,
                      options.sortOrder ?? 'asc',
                      this.nullsLastSortColumns.includes(options.sortBy)
                  )
                : undefined;
            const tieBreakClause =
                orderClause && options?.thenSortBy
                    ? buildOrderByClause(options.thenSortBy, this.table, 'asc')
                    : undefined;

            // Build query - use $dynamic() to allow conditional chaining
            const baseQuery = db.select().from(this.table).where(finalWhereClause).$dynamic();
            const sortedQuery = orderClause
                ? baseQuery.orderBy(
                      ...(tieBreakClause ? [orderClause, tieBreakClause] : [orderClause])
                  )
                : baseQuery;

            // Forward `includeDeleted` verbatim so subclasses whose `count()` override
            // applies a default soft-delete filter (HOS-274) make the SAME
            // include/exclude decision for `total` that this method made for `items` —
            // otherwise a caller-provided `includeDeleted: true` would filter `items`
            // but leave `total` counting only non-deleted rows (or vice versa).
            const [items, total] = await Promise.all([
                sortedQuery.limit(pageSize).offset(offset),
                this.count(safeWhere, {
                    additionalConditions,
                    tx,
                    includeDeleted: options?.includeDeleted
                })
            ]);

            const result = { items: items as T[], total };
            try {
                logQuery(this.entityName, 'findAll', logContext, result);
            } catch {}
            return result;
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            try {
                logError(this.entityName, 'findAll', logContext, err);
            } catch {}
            throw new DbError(this.entityName, 'findAll', logContext, err.message, err);
        }
    }

    /**
     * Finds an entity by its unique ID.
     * @param id - The entity ID
     * @param tx - Optional transaction client
     * @returns Promise resolving to the entity or null if not found
     */
    async findById(id: string, tx?: DrizzleClient): Promise<T | null> {
        if (id === null || id === undefined) return null;
        const db = this.getClient(tx);
        try {
            const whereClause = buildWhereClause({ id }, this.table);
            const result = await db.select().from(this.table).where(whereClause).limit(1);
            try {
                logQuery(this.entityName, 'findById', { id }, result);
            } catch {}
            return (result[0] as T) ?? null;
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            try {
                logError(this.entityName, 'findById', { id }, err);
            } catch {}
            throw new DbError(this.entityName, 'findById', { id }, err.message, err);
        }
    }

    /**
     * Finds multiple entities by their primary key IDs in a single batch query.
     *
     * Issues exactly ONE `SELECT ... WHERE id IN (ids)` query regardless of how many IDs
     * are provided. This is the correct replacement for calling `findById` in a loop,
     * which produces N sequential round trips.
     *
     * Semantics match `findById`: no soft-delete filtering is applied. Rows with a non-null
     * `deletedAt` are returned just as `findById` would return them. Callers that need to
     * exclude soft-deleted rows must filter the result themselves.
     *
     * @param ids - Array of entity IDs to fetch. Duplicate IDs are deduplicated by the DB
     *   engine (all returned rows are distinct primary-key matches).
     * @param tx - Optional transaction client.
     * @returns Promise resolving to an array of found entities. Entities not found (by ID)
     *   are simply absent from the result — no error is thrown for missing IDs.
     *   Returns an empty array immediately without a DB round trip when `ids` is empty.
     */
    async findByIds(ids: readonly string[], tx?: DrizzleClient): Promise<T[]> {
        if (ids.length === 0) return [];
        const logContext = { ids, count: ids.length };
        try {
            const tableRecord = this.table as unknown as Record<string, unknown>;
            const idColumn = tableRecord.id;
            if (!idColumn) {
                throw new Error(
                    `Table '${this.entityName}' does not have an 'id' column — findByIds is not supported`
                );
            }
            const db = this.getClient(tx);
            const result = await db
                .select()
                .from(this.table)
                .where(inArray(idColumn as Parameters<typeof inArray>[0], ids as string[]));
            try {
                logQuery(this.entityName, 'findByIds', logContext, result);
            } catch {}
            return result as T[];
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            try {
                logError(this.entityName, 'findByIds', logContext, err);
            } catch {}
            throw new DbError(this.entityName, 'findByIds', logContext, err.message, err);
        }
    }

    /**
     * Finds a single entity matching the where clause.
     * @param where - The filter object
     * @param tx - Optional transaction client
     * @returns Promise resolving to the entity or null if not found
     */
    async findOne(where: Record<string, unknown>, tx?: DrizzleClient): Promise<T | null> {
        const db = this.getClient(tx);
        const safeWhere = where ?? {};
        try {
            const whereClause = buildWhereClause(safeWhere, this.table);
            const result = await db.select().from(this.table).where(whereClause).limit(1);
            try {
                logQuery(this.entityName, 'findOne', safeWhere, result);
            } catch {}
            return (result[0] as T) ?? null;
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            try {
                logError(this.entityName, 'findOne', safeWhere, err);
            } catch {}
            throw new DbError(this.entityName, 'findOne', safeWhere, err.message, err);
        }
    }

    /**
     * Creates a new entity.
     * @param data - The entity data
     * @param tx - Optional transaction client
     * @returns Promise resolving to the created entity
     */
    async create(data: Partial<T>, tx?: DrizzleClient): Promise<T> {
        const db = this.getClient(tx);
        try {
            const result = await db.insert(this.table).values(data).returning();
            try {
                logQuery(this.entityName, 'create', data, result);
            } catch {}
            if (!result[0]) throw new Error(`Insert failed for entity '${this.entityName}'`);
            return result[0] as T;
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            try {
                logError(this.entityName, 'create', data, err);
            } catch {}
            throw new DbError(this.entityName, 'create', data, err.message, err);
        }
    }

    /**
     * Updates entities matching the where clause.
     *
     * **JSONB merge path** (opt-in per subclass):
     * When `mergeableJsonbColumns` is non-empty AND the patch contains at least one key
     * from that list, `update()` wraps the operation in a transaction and:
     *   1. Issues `SELECT id ... FOR UPDATE` to acquire a pessimistic row lock.
     *      If the row does not exist, returns `null` immediately without issuing the UPDATE.
     *   2. Builds the SET clause using `buildMergeSetClause`, replacing each JSONB column
     *      assignment with `existing_col || patch_value::jsonb` (shallow merge via PostgreSQL
     *      `||` operator) while leaving non-JSONB columns as plain replacements.
     *
     * When `mergeableJsonbColumns` is empty OR the patch has no intersection with it, the
     * existing plain-replacement path runs unchanged (zero overhead).
     *
     * @param where - The filter object — must be non-empty
     * @param data - The fields to update
     * @param tx - Optional transaction client (reused via `withTransaction` passthrough)
     * @returns Promise resolving to the updated entity or null if not found
     */
    async update(
        where: Record<string, unknown>,
        data: Partial<T>,
        tx?: DrizzleClient
    ): Promise<T | null> {
        if (!where || Object.keys(where).length === 0) {
            throw new DbError(
                this.entityName,
                'update',
                where,
                'where clause cannot be empty — this would update all records'
            );
        }
        const safeWhere = where ?? {};
        const safeData = data ?? {};

        if (Object.keys(safeData).length === 0) return null;

        // Determine whether any patch key requires JSONB merge semantics.
        const needsMerge =
            this.mergeableJsonbColumns.length > 0 &&
            Object.keys(safeData).some((k) => this.mergeableJsonbColumns.includes(k));

        if (needsMerge) {
            return this._updateWithMerge(safeWhere, safeData, tx);
        }

        // Plain-replacement path (unchanged).
        const db = this.getClient(tx);
        try {
            const whereClause = buildWhereClause(safeWhere, this.table);
            const result = await db.update(this.table).set(safeData).where(whereClause).returning();
            try {
                logQuery(this.entityName, 'update', { where: safeWhere, data: safeData }, result);
            } catch {}
            return (result[0] as T) ?? null;
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            try {
                logError(this.entityName, 'update', { where: safeWhere, data: safeData }, err);
            } catch {}
            throw new DbError(
                this.entityName,
                'update',
                { where: safeWhere, data: safeData },
                err.message,
                err
            );
        }
    }

    /**
     * Internal: executes an UPDATE with JSONB merge semantics inside a transaction.
     *
     * Steps:
     *   1. `SELECT id FROM <table> WHERE <where> FOR UPDATE` — acquires a pessimistic row
     *      lock and confirms the row exists. Returns `null` immediately if no row matched.
     *   2. Builds a mixed SET clause via `buildMergeSetClause` — mergeable JSONB columns
     *      use `existing || patch::jsonb`; all other columns use plain assignment.
     *   3. Executes the UPDATE ... RETURNING and returns the first row or null.
     *
     * @param safeWhere - Non-empty filter object (already validated by `update()`).
     * @param safeData - Partial entity patch (already validated by `update()`).
     * @param tx - Optional outer transaction client — forwarded to `withTransaction`.
     * @returns The updated entity row, or `null` if the WHERE matched no row.
     */
    private async _updateWithMerge(
        safeWhere: Record<string, unknown>,
        safeData: Partial<T>,
        tx?: DrizzleClient
    ): Promise<T | null> {
        try {
            return await withTransaction(async (innerTx) => {
                const whereClause = buildWhereClause(safeWhere, this.table);

                // Acquire pessimistic row lock — verify the row exists before updating.
                // We use a raw sql`` fragment via execute() because Drizzle's .for('update')
                // is not available on all select builder variants.
                const lockResult = await innerTx.execute(
                    sql`SELECT id FROM ${this.table} WHERE ${whereClause} FOR UPDATE`
                );

                // lockResult.rows is the pg driver's row array.
                const rows = (lockResult as unknown as { rows?: unknown[] }).rows;
                if (!rows || rows.length === 0) {
                    return null;
                }

                // Build the SET clause with merge semantics for declared JSONB columns.
                const setClause = buildMergeSetClause(
                    safeData as Record<string, unknown>,
                    this.table,
                    this.mergeableJsonbColumns
                );

                const result = await innerTx
                    .update(this.table)
                    .set(setClause)
                    .where(whereClause)
                    .returning();

                try {
                    logQuery(
                        this.entityName,
                        'update(merge)',
                        { where: safeWhere, data: safeData },
                        result
                    );
                } catch {}

                return (result[0] as T) ?? null;
            }, tx);
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            try {
                logError(this.entityName, 'update', { where: safeWhere, data: safeData }, err);
            } catch {}
            throw new DbError(
                this.entityName,
                'update',
                { where: safeWhere, data: safeData },
                err.message,
                err
            );
        }
    }

    /**
     * Counts entities matching the given where clause and optional additional conditions.
     *
     * @param where - Record of column-value pairs for filtering
     * @param options - Optional configuration: tx for transaction, additionalConditions for extra SQL.
     *   `includeDeleted` is accepted here as a passthrough option only — this base implementation
     *   does not act on it (see {@link findAll} for the same note).
     * @returns Promise resolving to the count
     */
    async count(
        where: Record<string, unknown>,
        options?: { additionalConditions?: SQL[]; tx?: DrizzleClient; includeDeleted?: boolean }
    ): Promise<number> {
        const { additionalConditions = [], tx } = options ?? {};
        const db = this.getClient(tx);
        const safeWhere = where ?? {};
        try {
            const baseWhereClause = buildWhereClause(safeWhere, this.table);

            const allConditions: SQL[] = [];
            if (baseWhereClause) allConditions.push(baseWhereClause);
            if (additionalConditions.length > 0) allConditions.push(...additionalConditions);

            const finalWhereClause =
                allConditions.length === 0
                    ? undefined
                    : allConditions.length === 1
                      ? allConditions[0]
                      : and(...allConditions);

            const result = await db
                .select({ count: count() })
                .from(this.table)
                .where(finalWhereClause);

            try {
                logQuery(this.entityName, 'count', safeWhere, result);
            } catch {}
            // Drizzle types count() as SQL<number> but pg driver returns bigint as string.
            // The explicit Number() coercion is required — do not remove.
            return Number(result[0]?.count ?? 0);
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            try {
                logError(this.entityName, 'count', safeWhere, err);
            } catch {}
            throw new DbError(this.entityName, 'count', safeWhere, err.message, err);
        }
    }

    /**
     * Executes a raw SQL query.
     * @param query - The SQL query
     * @param tx - Optional transaction client
     * @returns Promise resolving to the query result
     */
    async raw(query: SQL, tx?: DrizzleClient): Promise<unknown> {
        const db = this.getClient(tx);
        try {
            const result = await db.execute(query);
            try {
                logQuery(this.entityName, 'raw', query, result);
            } catch {}
            return result;
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            try {
                logError(this.entityName, 'raw', query, err);
            } catch {}
            throw new DbError(this.entityName, 'raw', query, err.message, err);
        }
    }

    /**
     * Hard deletes entities matching the where clause.
     * @param where - The filter object
     * @param tx - Optional transaction client
     * @returns Promise resolving to the number of deleted rows
     */
    async hardDelete(where: Record<string, unknown>, tx?: DrizzleClient): Promise<number> {
        if (!where || Object.keys(where).length === 0) {
            throw new DbError(
                this.entityName,
                'hardDelete',
                where,
                'where clause cannot be empty — this would delete all records'
            );
        }
        const db = this.getClient(tx);
        const safeWhere = where ?? {};
        try {
            const whereClause = buildWhereClause(safeWhere, this.table);
            const result = await db.delete(this.table).where(whereClause).returning();
            try {
                logQuery(this.entityName, 'hardDelete', safeWhere, result);
            } catch {}
            return result.length;
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            try {
                logError(this.entityName, 'hardDelete', safeWhere, err);
            } catch {}
            throw new DbError(this.entityName, 'hardDelete', safeWhere, err.message, err);
        }
    }

    /**
     * Soft deletes entities matching the where clause.
     *
     * Stamps `deletedAt`, `updatedAt` and — on every table that declares the
     * column — `deletedById`, so a deleted row records WHO deleted it and not
     * only when (HOS-556 / HOS-559).
     *
     * `deletedById` is a required argument rather than an optional one on
     * purpose: it is the only thing that makes a delete auditable, and an
     * optional parameter is how it went missing on every call site in the
     * first place. Callers acting without a real user (crons, reconcilers,
     * system cascades) must pass `null` explicitly — the column is a FK to
     * `users.id`, so a synthetic actor id would violate it.
     *
     * Tables without a `deletedById` column (the `r_*` relation tables, the
     * legacy qzpay-owned billing tables, since removed by HOS-1416) simply do not receive the field.
     *
     * @param where - The filter object
     * @param deletedById - Id of the user performing the delete, or `null` for a system-initiated one
     * @param tx - Optional transaction client
     * @returns Promise resolving to the number of deleted rows
     */
    async softDelete(
        where: Record<string, unknown>,
        deletedById: string | null,
        tx?: DrizzleClient
    ): Promise<number> {
        if (!where || Object.keys(where).length === 0) {
            throw new DbError(
                this.entityName,
                'softDelete',
                where,
                'where clause cannot be empty — this would soft-delete all records'
            );
        }
        if (!('deletedAt' in this.table)) {
            throw new DbError(
                this.entityName,
                'softDelete',
                where,
                `Table '${this.entityName}' does not have a deletedAt column — soft delete is not supported`
            );
        }
        const db = this.getClient(tx);
        const safeWhere = where ?? {};
        try {
            const whereClause = buildWhereClause(safeWhere, this.table);
            const now = new Date();
            const patch: Record<string, unknown> = { deletedAt: now, updatedAt: now };
            if ('deletedById' in this.table) {
                patch.deletedById = deletedById;
            }
            const result = await db.update(this.table).set(patch).where(whereClause).returning();
            try {
                logQuery(this.entityName, 'softDelete', safeWhere, result);
            } catch {}
            return result.length;
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            try {
                logError(this.entityName, 'softDelete', safeWhere, err);
            } catch {}
            throw new DbError(this.entityName, 'softDelete', safeWhere, err.message, err);
        }
    }

    /**
     * Restores a soft-deleted record by clearing deletedAt.
     *
     * On tables with a `lifecycleState` column it also resets that column to
     * `ACTIVE`, unless the model sets {@link restoreKeepsLifecycleState}.
     *
     * WARNING: For billing_addon_purchases, restoring does NOT re-provision
     * entitlements. You must manually call AddonEntitlementService.applyAddonEntitlements()
     * after restoring an addon purchase to re-grant customer access.
     *
     * @param where - The filter object
     * @param tx - Optional transaction client
     * @returns Promise resolving to the number of restored rows
     */
    async restore(where: Record<string, unknown>, tx?: DrizzleClient): Promise<number> {
        if (!where || Object.keys(where).length === 0) {
            throw new DbError(
                this.entityName,
                'restore',
                where,
                'where clause cannot be empty — this would restore all soft-deleted records'
            );
        }
        if (!('deletedAt' in this.table)) {
            throw new DbError(
                this.entityName,
                'restore',
                where,
                `Table '${this.entityName}' does not have a deletedAt column — restore is not supported`
            );
        }
        const db = this.getClient(tx);
        const safeWhere = where ?? {};
        try {
            const whereClause = buildWhereClause(safeWhere, this.table);
            // SPEC-063-gaps T-001 (GAP-063-022, CRITICAL): when restoring a
            // soft-deleted row whose table has a `lifecycleState` column, reset the
            // lifecycle to ACTIVE. Without this, a record that was archived and then
            // soft-deleted would come back ARCHIVED and stay HIDDEN from every
            // ACTIVE-only public read, while the admin was told it was restored.
            // Models that set `restoreKeepsLifecycleState` (catalogs and tags,
            // HOS-2366) opt out and keep the state the row had when deleted. The
            // Drizzle column-metadata probe (`'lifecycleState' in this.table`)
            // keeps this a no-op for tables that don't track lifecycle state.
            const setPayload: Record<string, unknown> = {
                deletedAt: null,
                updatedAt: new Date()
            };
            if ('lifecycleState' in this.table && !this.restoreKeepsLifecycleState) {
                setPayload.lifecycleState = 'ACTIVE';
            }
            const result = await db
                .update(this.table)
                .set(setPayload)
                .where(whereClause)
                .returning();
            try {
                logQuery(this.entityName, 'restore', safeWhere, result);
            } catch {}
            return result.length;
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            try {
                logError(this.entityName, 'restore', safeWhere, err);
            } catch {}
            throw new DbError(this.entityName, 'restore', safeWhere, err.message, err);
        }
    }

    /**
     * Finds an entity with its relations.
     *
     * NOTE: This base implementation is a STUB that ignores the `relations` parameter.
     * It only performs a simple `select().from().where().limit(1)` without any joins.
     * Subclasses MUST override this method to actually load relations.
     *
     * @see {@link findOneWithRelations} for the generic, service-configured single-entity
     *   relation loader (SPEC-066). Unlike this stub, `findOneWithRelations` uses Drizzle's
     *   relational query API (`db.query[table].findFirst`) and accepts dynamic relation configs
     *   from `getDefaultGetByIdRelations()`.
     * @see {@link findAllWithRelations} for the paginated list equivalent that loads relations
     *   via `getDefaultListRelations()`.
     *
     * @param where - The filter object
     * @param relations - The relations to include (ignored in base implementation)
     * @param tx - Optional transaction client
     * @returns Promise resolving to the entity or null if not found
     */
    async findWithRelations(
        where: Record<string, unknown>,
        relations: Record<string, boolean | Record<string, unknown>>,
        tx?: DrizzleClient
    ): Promise<T | null> {
        warnUnknownRelationKeys(relations, this.validRelationKeys, this.entityName);
        const db = this.getClient(tx);
        const safeWhere = where ?? {};
        try {
            const whereClause = buildWhereClause(safeWhere, this.table);
            const result = await db.select().from(this.table).where(whereClause).limit(1);
            try {
                logQuery(
                    this.entityName,
                    'findWithRelations',
                    { where: safeWhere, relations },
                    result
                );
            } catch {}
            return (result[0] as T) ?? null;
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            try {
                logError(
                    this.entityName,
                    'findWithRelations',
                    { where: safeWhere, relations },
                    err
                );
            } catch {}
            throw new DbError(
                this.entityName,
                'findWithRelations',
                { where: safeWhere, relations },
                err.message,
                err
            );
        }
    }

    /**
     * Updates an entity by its unique ID.
     * @param id - The entity ID
     * @param data - The fields to update
     * @param tx - Optional transaction client
     */
    async updateById(id: string, data: Partial<T>, tx?: DrizzleClient): Promise<void> {
        await this.update({ id }, data, tx);
    }

    /**
     * Finds a single entity with its relations populated using Drizzle's `findFirst()`.
     *
     * Unlike `findWithRelations()` (which is a stub overridden by subclasses), this method
     * provides a GENERIC implementation backed by `db.query[tableName].findFirst()` and works
     * for any model that defines `getTableName()` correctly and has Drizzle relations configured.
     *
     * Supports nested relations (e.g., `{ sponsorship: { sponsor: true } }`).
     * When no active relations are detected (all values are `false` or empty objects), the method
     * falls back to `findOne()` to avoid the overhead of the relational query API.
     *
     * Note on soft-deleted related entities: Drizzle's `findFirst({ with })` loads related
     * records regardless of their `deletedAt` status. No filtering is applied to relations.
     * This is intentional — soft-deleted related entities may represent valid historical context
     * (e.g., "this accommodation was managed by [deleted user]"). The decision is documented
     * in ADR-023 and the per-service decisions live in
     * `packages/service-core/docs/soft-deleted-relations-manifest.md`.
     *
     * Services that DO need to hide soft-deleted relations from consumers should call
     * `filterSoftDeletedRelations` from `@repo/service-core` inside `_afterGetByField`
     * (single entity) or after `_executeSearch` / `_executeAdminSearch` (lists).
     *
     * @see {@link findWithRelations} for the per-model stub with hardcoded relations.
     *   That method is overridden by 16 subclasses and uses manual relation translation.
     * @see {@link findAllWithRelations} for the paginated list equivalent.
     *
     * @param where - Filter conditions used to locate the entity
     * @param relations - Relations to include, e.g. `{ destination: true, owner: true }`
     *   or nested `{ sponsorship: { sponsor: true } }`. `false` values are treated as absent.
     * @param tx - Optional transaction client. When provided, all queries execute within this
     *   transaction. When omitted, the global database connection is used.
     * @returns Promise resolving to the entity with the requested relations populated,
     *   or `null` if no matching entity is found.
     *
     * @throws {DbError} If the table name is not defined or the query execution fails.
     *
     * @example
     * ```ts
     * const accommodation = await model.findOneWithRelations(
     *   { slug: 'hotel-paradise' },
     *   { destination: true, owner: true, amenities: true }
     * );
     *
     * // Nested relations
     * const event = await model.findOneWithRelations(
     *   { id: 'uuid-here' },
     *   { sponsorship: { sponsor: true }, destination: true }
     * );
     * ```
     */
    async findOneWithRelations(
        where: Record<string, unknown>,
        relations: Record<string, boolean | Record<string, unknown>>,
        tx?: DrizzleClient
    ): Promise<T | null> {
        const logContext = { where, relations };

        try {
            // Validate relations object first — warnUnknownRelationKeys would explode on null/non-object
            if (!relations || typeof relations !== 'object') {
                throw new Error('Relations must be a valid object');
            }

            warnUnknownRelationKeys(relations, this.validRelationKeys, this.entityName);

            // Check if any relations are actually requested
            const hasRelations = Object.values(relations).some((value) => {
                if (typeof value === 'boolean') return value;
                if (typeof value === 'object' && value !== null) {
                    return Object.values(value).some(Boolean);
                }
                return false;
            });

            if (!hasRelations) {
                // Fall back to regular findOne if no relations requested
                logQuery(
                    this.entityName,
                    'findOneWithRelations',
                    { ...logContext, inTransaction: !!tx },
                    'Falling back to findOne - no relations requested'
                );
                return this.findOne(where, tx);
            }

            // Only acquire db client when relations are actually needed
            const db = this.getClient(tx);

            // Get table name for dynamic query
            const tableName = this.getTableName();
            if (!tableName) {
                throw new Error(`Table name not defined for entity: ${this.entityName}`);
            }

            // Build WHERE clause using existing helper
            const whereClause = buildWhereClause(where, this.table);

            // Known limitation: db.query is cast to Record<string, unknown> because BaseModel
            // is not generic over the table type. Query results are cast to T without type guards.
            // Future fix: make BaseModel generic over table type for correct Drizzle inference.
            const queryTable = (db.query as Record<string, unknown>)[tableName];
            if (!queryTable || typeof queryTable !== 'object' || !('findFirst' in queryTable)) {
                throw new Error(`Invalid table configuration for: ${tableName}`);
            }

            // Type assertion for the query method - verified above that findFirst exists
            interface QueryableTable {
                findFirst: (options: {
                    where?: unknown;
                    with?: Record<string, boolean | Record<string, unknown>>;
                }) => Promise<unknown | undefined>;
            }
            const typedQueryTable = queryTable as QueryableTable;

            const transformedRelations = transformRelationsForDrizzle(relations);

            const result = await typedQueryTable.findFirst({
                where: whereClause,
                with: transformedRelations
            });

            // Drizzle's findFirst() returns undefined when no row matches.
            // Hospeda convention: convert undefined to null.
            const entity = (result as T) ?? null;

            try {
                logQuery(
                    this.entityName,
                    'findOneWithRelations',
                    { ...logContext, inTransaction: !!tx },
                    { found: entity !== null, hasRelations: true }
                );
            } catch {}

            return entity;
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            try {
                logError(this.entityName, 'findOneWithRelations', logContext, err);
            } catch {}
            throw new DbError(
                this.entityName,
                'findOneWithRelations',
                logContext,
                err.message,
                err
            );
        }
    }

    /**
     * Finds all entities with specified relations populated.
     * Supports nested relations (e.g., { sponsorship: { sponsor: true } })
     *
     * Pagination is ALWAYS applied to prevent unbounded queries:
     * - If no pagination options are provided, defaults to page=1, pageSize=DEFAULT_PAGE_SIZE
     * - pageSize is capped at MAX_PAGE_SIZE (200) to prevent memory issues
     *
     * Note on soft-deleted related entities: like `findOneWithRelations`, this method loads
     * related records regardless of their `deletedAt` status. See `findOneWithRelations` JSDoc
     * and ADR-023 for the design rationale, plus the per-service manifest at
     * `packages/service-core/docs/soft-deleted-relations-manifest.md` for which services
     * filter relations and which expose them as historical context.
     *
     * @see {@link findWithRelations} for the per-model stub with hardcoded relations.
     * @see {@link findOneWithRelations} for the single-entity equivalent used by `getById`.
     *
     * @param relations Relations to include (e.g., { destination: true, sponsorship: { sponsor: true } })
     * @param where Filter conditions
     * @param options Pagination and other options. `includeDeleted` is accepted here as a
     *   passthrough option only — this base implementation does not act on it (see {@link findAll}
     *   for the same note).
     * @param additionalConditions Optional extra SQL conditions to combine with the where clause.
     *   Must reference base table columns only. Conditions on related table columns will fail
     *   silently because the parallel count() query has no joins.
     * @param tx - Optional transaction client for atomic operations. When provided, all queries execute
     *   within this transaction. When omitted, the global database connection is used.
     * @returns Promise resolving to paginated list with relations
     */
    async findAllWithRelations(
        relations: Record<string, boolean | Record<string, unknown>>,
        where: Record<string, unknown> = {},
        options: Omit<PaginatedListOptions, 'relations'> & {
            includeDeleted?: boolean;
            featuredFirst?: boolean;
            /**
             * Tie-break column, ascending, applied after `sortBy`: same contract as in
             * {@link findAll}. Ignored when `sortBy` is absent.
             */
            thenSortBy?: string;
        } = {},
        additionalConditions?: SQL[],
        tx?: DrizzleClient
    ): Promise<{ items: T[]; total: number }> {
        // Always apply pagination - default to page 1 with DEFAULT_PAGE_SIZE
        const page = options.page ?? 1;
        // Cap pageSize at MAX_PAGE_SIZE to prevent memory issues
        const requestedPageSize = options.pageSize ?? DEFAULT_PAGE_SIZE;
        const pageSize = Math.min(requestedPageSize, MAX_PAGE_SIZE);
        const offset = (page - 1) * pageSize;

        try {
            // Validate relations object
            if (!relations || typeof relations !== 'object') {
                throw new Error('Relations must be a valid object');
            }

            warnUnknownRelationKeys(relations, this.validRelationKeys, this.entityName);

            // Check if any relations are actually requested
            const hasRelations = Object.values(relations).some((value) => {
                // Check for boolean true or object with relations
                if (typeof value === 'boolean') return value;
                if (typeof value === 'object' && value !== null) {
                    return Object.values(value).some(Boolean);
                }
                return false;
            });

            if (!hasRelations) {
                // Fall back to regular findAll if no relations requested
                logQuery(
                    this.entityName,
                    'findAllWithRelations',
                    { where, options, relations, inTransaction: !!tx },
                    'Falling back to findAll - no relations requested'
                );
                return this.findAll(where, options, additionalConditions, tx);
            }

            // Only acquire db client when relations are actually needed
            const db = this.getClient(tx);

            // Get table name for dynamic query
            const tableName = this.getTableName();
            if (!tableName) {
                throw new Error(`Table name not defined for entity: ${this.entityName}`);
            }

            // Build WHERE clause using existing helper and combine with additional conditions
            const baseWhereClause = buildWhereClause(where, this.table);

            const allConditions: SQL[] = [];
            if (baseWhereClause) allConditions.push(baseWhereClause);
            if (additionalConditions) allConditions.push(...additionalConditions);

            // allConditions[0] is typed as SQL | undefined, but the length === 1 guard
            // guarantees it is defined. Drizzle's .where() accepts SQL | undefined anyway.
            const whereClause =
                allConditions.length === 0
                    ? undefined
                    : allConditions.length === 1
                      ? allConditions[0]
                      : and(...allConditions);

            // Known limitation: db.query is cast to Record<string, unknown> because BaseModel
            // is not generic over the table type. Query results are cast to T[] without type guards.
            // Future fix: make BaseModel generic over table type for correct Drizzle inference.
            const queryTable = (db.query as Record<string, unknown>)[tableName];
            if (!queryTable || typeof queryTable !== 'object' || !('findMany' in queryTable)) {
                throw new Error(`Invalid table configuration for: ${tableName}`);
            }

            // Type assertion for the query method - verified above that findMany exists
            interface QueryableTable {
                findMany: (options: {
                    where?: unknown;
                    with?: Record<string, boolean | Record<string, unknown>>;
                    orderBy?: unknown;
                    limit?: number;
                    offset?: number;
                }) => Promise<unknown[]>;
            }
            const typedQueryTable = queryTable as QueryableTable;

            // Pagination is always applied to prevent unbounded queries
            const transformedRelations = transformRelationsForDrizzle(relations);

            // Build optional orderBy clause
            const orderByClause = options.sortBy
                ? buildOrderByClause(
                      options.sortBy,
                      this.table,
                      options.sortOrder ?? 'asc',
                      this.nullsLastSortColumns.includes(options.sortBy)
                  )
                : undefined;

            const featuredColumn = this.featuredFirstColumn
                ? getTableColumns(this.table)[this.featuredFirstColumn]
                : undefined;
            const tieBreak =
                orderByClause && options.thenSortBy
                    ? buildOrderByClause(options.thenSortBy, this.table, 'asc')
                    : undefined;
            const orderBy = [
                ...(options.featuredFirst && featuredColumn ? [desc(featuredColumn)] : []),
                ...(orderByClause ? [orderByClause] : []),
                ...(tieBreak ? [tieBreak] : [])
            ];

            const queryOptions = {
                where: whereClause,
                with: transformedRelations,
                ...(orderBy.length ? { orderBy } : {}),
                limit: pageSize,
                offset: offset
            };

            // Execute query with relations and get total count.
            // Known limitation: under READ COMMITTED, findMany and count may see different
            // committed data if concurrent writes occur between the two queries.
            // Also: additionalConditions must reference base table columns only — count()
            // has no joins, so conditions on related table columns will fail silently.
            // `includeDeleted` is forwarded verbatim for the same reason as in findAll()
            // above — keeps `items` and `total` in agreement for subclasses that default
            // to excluding soft-deleted rows (HOS-274).
            const [items, totalCount] = await Promise.all([
                typedQueryTable.findMany(queryOptions),
                this.count(where, {
                    additionalConditions,
                    tx,
                    includeDeleted: options.includeDeleted
                })
            ]);

            const result = { items: items as T[], total: totalCount };

            try {
                logQuery(
                    this.entityName,
                    'findAllWithRelations',
                    {
                        where,
                        options: { page, pageSize, requestedPageSize },
                        relations,
                        inTransaction: !!tx
                    },
                    {
                        itemCount: items.length,
                        total: totalCount,
                        hasRelations: true
                    }
                );
            } catch {}

            return result;
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            try {
                logError(
                    this.entityName,
                    'findAllWithRelations',
                    { where, options, relations, inTransaction: !!tx },
                    err
                );
            } catch {}
            throw new DbError(
                this.entityName,
                'findAllWithRelations',
                { where, options, relations },
                err.message,
                err
            );
        }
    }
}
