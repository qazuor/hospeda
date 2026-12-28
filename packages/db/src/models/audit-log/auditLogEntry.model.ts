import {
    and,
    count,
    eq,
    gte,
    inArray,
    isNotNull,
    isNull,
    lt,
    lte,
    notExists,
    type SQL
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { BaseModelImpl } from '../../base/base.model.ts';
import { auditLogEntries } from '../../schemas/audit-log/audit_log_entry.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';

/**
 * Validated sort input for audit log list queries.
 * Field is constrained to the whitelisted sortable columns; direction is asc | desc.
 * This type is intentionally inline (not imported from @repo/schemas) so the db
 * package stays independent of the schemas package at the type level.
 */
export interface AuditLogEntrySortInput {
    /** Whitelisted sortable field — only loggedAt and severity are accepted */
    field: 'loggedAt' | 'severity';
    /** Sort direction */
    direction: 'asc' | 'desc';
}

/** Row type inferred from the audit_log_entries table */
type AuditLogEntry = typeof auditLogEntries.$inferSelect;

/** Insert type inferred from the audit_log_entries table */
type AuditLogEntryInsert = typeof auditLogEntries.$inferInsert;

/**
 * Model for the append-only `audit_log_entries` table (SPEC-162).
 *
 * Persists the audit/security events emitted by `audit-logger.ts` and powers the
 * two admin log viewers (audit + security), discriminated by `logType`.
 *
 * Inserts come fire-and-forget from the audit-logger's injected persister (via
 * {@link createQuiet}); the table is append-only (no soft-delete).
 *
 * Custom queries (time-range listing) live here because they need range
 * conditions, which the generic BaseModel helpers (equality-only `where`) cannot
 * express.
 */
export class AuditLogEntryModel extends BaseModelImpl<AuditLogEntry> {
    protected table = auditLogEntries;
    public entityName = 'audit_log_entries';

    protected getTableName(): string {
        return 'auditLogEntries';
    }

    /**
     * Inserts a log entry WITHOUT emitting any DB-layer log (no logQuery /
     * logError).
     *
     * This is the write path used by the audit-logger's persister. The base
     * `create` logs its own failure via `dbLogger.error(...)`; keeping this path
     * log-free prevents a failed insert from re-entering the logger while the DB
     * is down.
     *
     * @param data - The entry row to insert.
     * @param tx - Optional transaction client.
     * @returns The created entry.
     * @throws The raw driver error on failure — callers MUST catch (the persister
     * is fire-and-forget).
     */
    async createQuiet(data: AuditLogEntryInsert, tx?: DrizzleClient): Promise<AuditLogEntry> {
        const db = this.getClient(tx);
        const result = await db.insert(auditLogEntries).values(data).returning();
        if (!result[0]) {
            throw new Error(`Insert failed for entity '${this.entityName}'`);
        }
        return result[0] as AuditLogEntry;
    }

    /**
     * Stamps the response status on an entry written before its operation ran
     * (HOS-354). It fills a null once and never rewrites a recorded result. Emits no
     * DB-layer log, like {@link createQuiet}.
     *
     * @param input.id - The entry.
     * @param input.statusCode - HTTP status the operation answered with.
     * @returns `true` when the entry was waiting for its result.
     */
    async setStatusCodeQuiet(
        input: { readonly id: string; readonly statusCode: number },
        tx?: DrizzleClient
    ): Promise<boolean> {
        const rows = await this.getClient(tx)
            .update(auditLogEntries)
            .set({ statusCode: input.statusCode })
            .where(and(eq(auditLogEntries.id, input.id), isNull(auditLogEntries.statusCode)))
            .returning({ id: auditLogEntries.id });
        return rows.length > 0;
    }

    /**
     * Lists audit/security log entries matching the given filters, paginated and
     * sorted.
     *
     * Equality filters (`logType`/`eventType`/`severity`/`actorId`/`entity`/`action`/
     * `targetId`/`subjectId`) and the `loggedAt` date range are applied at the DB layer. Pagination + total count
     * come from the base `findAll`.
     *
     * An admin change writes two rows, its intent and its result (HOS-3785). An intent that
     * already has its result is left out of the page and of the total (HOS-3791).
     *
     * The sort field is whitelisted to `loggedAt` and `severity` only — the caller
     * MUST validate the field name before passing it here. The default sort is
     * `loggedAt desc` when no sort input is provided.
     *
     * @param filter - Optional filters (equality, date range), pagination, and sort.
     * @param tx - Optional transaction client.
     * @returns The matching page of entries and the total count.
     */
    async listEntries(
        filter: {
            logType?: string;
            eventType?: string;
            severity?: string;
            /** Exact match on the acting user UUID */
            actorId?: string;
            /** Exact match on the kind of resource changed */
            entity?: string;
            /** Exact match on what the change did */
            action?: string;
            /** Exact match on the id of the resource touched */
            targetId?: string;
            /** Exact match on the account the action was done on */
            subjectId?: string;
            fromDate?: Date;
            toDate?: Date;
            page?: number;
            pageSize?: number;
            /**
             * Validated sort input. Field must be a whitelisted column name.
             * When absent the default is loggedAt desc.
             */
            sort?: AuditLogEntrySortInput;
        } = {},
        tx?: DrizzleClient
    ): Promise<{ items: AuditLogEntry[]; total: number }> {
        const where: Record<string, unknown> = {};
        if (filter.logType) where.logType = filter.logType;
        if (filter.eventType) where.eventType = filter.eventType;
        if (filter.severity) where.severity = filter.severity;
        if (filter.actorId) where.actorId = filter.actorId;
        if (filter.entity) where.entity = filter.entity;
        if (filter.action) where.action = filter.action;
        if (filter.targetId) where.targetId = filter.targetId;
        if (filter.subjectId) where.subjectId = filter.subjectId;

        const result = alias(auditLogEntries, 'audit_result');
        const conditions: SQL[] = [
            notExists(
                this.getClient(tx)
                    .select({ id: result.id })
                    .from(result)
                    .where(eq(result.intentId, auditLogEntries.id))
            )
        ];
        if (filter.fromDate) conditions.push(gte(auditLogEntries.loggedAt, filter.fromDate));
        if (filter.toDate) conditions.push(lte(auditLogEntries.loggedAt, filter.toDate));

        const sortBy = filter.sort?.field ?? 'loggedAt';
        const sortOrder = filter.sort?.direction ?? 'desc';

        return this.findAll(
            where,
            {
                page: filter.page,
                pageSize: filter.pageSize,
                sortBy,
                sortOrder,
                // Changes of the same instant would repeat or vanish between pages without it.
                thenSortBy: 'id'
            },
            conditions,
            tx
        );
    }

    /**
     * The distinct entities and actions recorded since a date, in alphabetical order.
     *
     * @param input.logType - The family to look at.
     * @param input.since - Entries with `loggedAt` on or after this date.
     * @param tx - Optional transaction client.
     * @returns The values in use.
     */
    async listFacets(
        input: { readonly logType: string; readonly since: Date },
        tx?: DrizzleClient
    ): Promise<{ entities: string[]; actions: string[] }> {
        const db = this.getClient(tx);
        const valuesOf = async (
            column: typeof auditLogEntries.entity | typeof auditLogEntries.action
        ): Promise<string[]> => {
            const rows = await db
                .selectDistinct({ value: column })
                .from(auditLogEntries)
                .where(
                    and(
                        eq(auditLogEntries.logType, input.logType),
                        gte(auditLogEntries.loggedAt, input.since),
                        isNotNull(column)
                    )
                )
                .orderBy(column);
            return rows.flatMap(({ value }) => (value === null ? [] : [value]));
        };
        const [entities, actions] = await Promise.all([
            valuesOf(auditLogEntries.entity),
            valuesOf(auditLogEntries.action)
        ]);
        return { entities, actions };
    }

    /**
     * The rows a purge selects: `loggedAt` strictly before `before`, and, when
     * `eventType` is given, that event type only.
     */
    private purgeCondition(input: { before: Date; eventType?: string }): SQL {
        const olderThan = lt(auditLogEntries.loggedAt, input.before);
        if (input.eventType === undefined) return olderThan;
        return and(eq(auditLogEntries.eventType, input.eventType), olderThan) ?? olderThan;
    }

    /**
     * Hard-deletes entries emitted strictly before the given date.
     *
     * With `eventType`, only that event type is deleted: the MCP retention
     * (HOS-2335 D-13) purges `mcp.tool.call` and leaves every admin and
     * security row alone. Without it the delete spans every family, which is
     * why no cron calls it unscoped.
     *
     * With `limit`, at most that many rows go per call (a bounded batch: the
     * caller repeats until a batch comes back short). The batch is selected by
     * key inside the statement; no id is loaded into memory.
     *
     * @param input.before - Delete entries with `loggedAt` strictly before this date.
     * @param input.eventType - Only this event type, when given.
     * @param input.limit - Most rows deleted by this call, when given.
     * @param tx - Optional transaction client.
     * @returns The number of deleted rows.
     */
    async purgeOlderThan(
        input: { before: Date; eventType?: string; limit?: number },
        tx?: DrizzleClient
    ): Promise<number> {
        const db = this.getClient(tx);
        const condition = this.purgeCondition(input);
        const where =
            input.limit === undefined
                ? condition
                : inArray(
                      auditLogEntries.id,
                      db
                          .select({ id: auditLogEntries.id })
                          .from(auditLogEntries)
                          .where(condition)
                          .limit(input.limit)
                  );
        const result = await db
            .delete(auditLogEntries)
            .where(where)
            .returning({ id: auditLogEntries.id });
        return result.length;
    }

    /**
     * Counts the entries {@link purgeOlderThan} would delete with the same
     * `before` and `eventType` (a dry run reports it and deletes nothing).
     *
     * @param input.before - Entries with `loggedAt` strictly before this date.
     * @param input.eventType - Only this event type, when given.
     * @param tx - Optional transaction client.
     * @returns The number of matching rows.
     */
    async countOlderThan(
        input: { before: Date; eventType?: string },
        tx?: DrizzleClient
    ): Promise<number> {
        const db = this.getClient(tx);
        const [row] = await db
            .select({ total: count() })
            .from(auditLogEntries)
            .where(this.purgeCondition(input));
        return row?.total ?? 0;
    }

    /**
     * The distinct routes that changed something during some stays (HOS-354). A write
     * that was refused, or whose result was never stamped, changed nothing we can claim.
     *
     * @param input.accessSessionIds - Stays to look at.
     * @param tx - Optional transaction client.
     * @returns One entry per stay and message (`METHOD route`).
     */
    async listWritesByStay(
        input: { readonly accessSessionIds: readonly string[] },
        tx?: DrizzleClient
    ): Promise<readonly { readonly accessSessionId: string | null; readonly message: string }[]> {
        if (input.accessSessionIds.length === 0) return [];
        return this.getClient(tx)
            .selectDistinct({
                accessSessionId: auditLogEntries.accessSessionId,
                message: auditLogEntries.message
            })
            .from(auditLogEntries)
            .where(
                and(
                    inArray(auditLogEntries.accessSessionId, [...input.accessSessionIds]),
                    lt(auditLogEntries.statusCode, 400)
                )
            );
    }
}

/** Singleton instance of AuditLogEntryModel for use across the application. */
export const auditLogEntryModel = new AuditLogEntryModel();
