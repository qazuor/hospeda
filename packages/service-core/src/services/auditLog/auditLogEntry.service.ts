import { AuditLogEntryModel, type McpActivityModel, mcpActivityModel } from '@repo/db';
import { AuditEventType } from '@repo/logger';
import {
    AUDIT_LOG_FACETS_DAYS,
    AUDIT_LOG_MESSAGE_MAX_LENGTH,
    type AuditLogEntry,
    type AuditLogEntryFilter,
    AuditLogEntryFilterSchema,
    AuditLogEntrySortInputSchema,
    type AuditLogFacets,
    type AuditLogListItem,
    type AuditLogType,
    AuditLogTypeEnum,
    type CreateAuditLogEntry,
    CreateAuditLogEntrySchema
} from '@repo/schemas';
import { z } from 'zod';
import { BaseService } from '../../base/base.service.js';
import type { Actor, ServiceConfig, ServiceContext, ServiceOutput } from '../../types/index.js';
import { checkCanViewAuditLogType } from './auditLog.permissions.js';

/** Default retention window (days) for the optional purge operation. */
const DEFAULT_RETENTION_DAYS = 90;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Months an admin change is kept (HOS-3789). */
export const ADMIN_MUTATION_RETENTION_MONTHS = 12;

/** Most rows one statement of {@link AuditLogEntryService.purgeAdminMutations} deletes. */
export const ADMIN_MUTATION_PURGE_BATCH_SIZE = 1000;

/** Outcome of {@link AuditLogEntryService.purgeAdminMutations}. */
export interface PurgeAdminMutationsOutput {
    readonly cutoff: Date;
    readonly deleted: number;
    /** Rows a dry run would delete; `0` on a real run. */
    readonly wouldDelete: number;
    /** The run stopped before the end; the rows left go on the next run. */
    readonly stoppedEarly: boolean;
}

/** Input schema for listEntries (logType + filter + optional sort; actor handled by wrapper). */
const ListEntriesInputSchema = z.object({
    logType: AuditLogTypeEnum,
    filter: AuditLogEntryFilterSchema,
    sort: AuditLogEntrySortInputSchema.optional()
});

/**
 * Service for persisted audit/security log entries (SPEC-162).
 *
 * Does NOT extend BaseCrudService: `audit_log_entries` is an append-only system
 * log, not a user-facing CRUD entity. Recording and purging are system
 * operations (no actor); the read path (listEntries) is admin-tier and gated by
 * the permission matching the requested `logType`
 * ({@link checkCanViewAuditLogType}).
 *
 * Recording is invoked fire-and-forget from the audit-logger's injected
 * persister: the caller is expected to `.catch()` the promise so a persistence
 * failure never breaks the logging call site.
 */
export class AuditLogEntryService extends BaseService {
    static readonly ENTITY_NAME = 'audit_log_entries';
    protected readonly entityName = AuditLogEntryService.ENTITY_NAME;
    protected readonly model: AuditLogEntryModel;

    private readonly people?: Pick<McpActivityModel, 'findUsers'>;

    constructor(
        ctx: ServiceConfig,
        model?: AuditLogEntryModel,
        people?: Pick<McpActivityModel, 'findUsers'>
    ) {
        super(ctx, AuditLogEntryService.ENTITY_NAME);
        this.model = model ?? new AuditLogEntryModel();
        this.people = people;
    }

    /**
     * Persists a single audit/security event.
     *
     * System operation (no actor). Validates the payload, truncates an oversized
     * `message` (keeping the full text under `data.messageFull`), and inserts the
     * row via the model's QUIET path (`createQuiet`): the insert emits no DB-layer
     * log, so a failed insert can never re-enter the logger through its own error
     * log. Throws on validation/DB failure — the persister MUST `.catch()` so
     * recording never breaks the logging call site.
     *
     * @param input.data - The event to persist.
     * @returns The created entry.
     */
    public async recordEntry(input: { data: CreateAuditLogEntry }): Promise<AuditLogEntry> {
        const data = CreateAuditLogEntrySchema.parse(input.data);

        let message = data.message;
        const dataField: Record<string, unknown> | undefined =
            data.data || message.length > AUDIT_LOG_MESSAGE_MAX_LENGTH
                ? { ...(data.data ?? {}) }
                : undefined;
        if (message.length > AUDIT_LOG_MESSAGE_MAX_LENGTH && dataField) {
            dataField.messageFull = message;
            message = message.slice(0, AUDIT_LOG_MESSAGE_MAX_LENGTH);
        }

        const created = await this.model.createQuiet({
            logType: data.logType,
            eventType: data.eventType,
            severity: data.severity,
            actorId: data.actorId ?? null,
            actorRole: data.actorRole ?? null,
            targetId: data.targetId ?? null,
            entity: data.entity ?? null,
            action: data.action ?? null,
            changedFields: data.changedFields ?? null,
            intentId: data.intentId ?? null,
            ip: data.ip ?? null,
            method: data.method ?? null,
            path: data.path ?? null,
            statusCode: data.statusCode ?? null,
            message,
            data: dataField ?? null,
            loggedAt: data.loggedAt
            // biome-ignore lint/suspicious/noExplicitAny: db Partial<row> vs schema type bridge
        } as any);

        // TYPE-WORKAROUND: AuditLogEntryModel uses its own local `$inferSelect` row type
        // while this service returns the @repo/schemas AuditLogEntry; the shapes are
        // structurally identical but TypeScript treats them as distinct nominal types.
        return created as unknown as AuditLogEntry;
    }

    /**
     * Lists audit/security log entries with filters, pagination, and optional sort
     * (admin-tier).
     *
     * The `logType` is supplied by the route (never the client) and selects both
     * the table filter and the required permission: `audit` → AUDIT_LOG_VIEW,
     * `security` → SECURITY_LOG_VIEW. The `sort` input must already be validated
     * by the caller; it is propagated as-is so the DB layer never receives
     * arbitrary field names.
     *
     * @param input.actor - Actor performing the action.
     * @param input.logType - Log family to query ('audit' | 'security').
     * @param input.filter - Optional filters + pagination.
     * @param input.sort - Optional validated sort (field whitelisted to loggedAt | severity).
     * @returns The matching page of entries and total count.
     */
    public async listEntries(input: {
        actor: Actor;
        logType: AuditLogType;
        filter?: Partial<AuditLogEntryFilter>;
        sort?: { field: 'loggedAt' | 'severity'; direction: 'asc' | 'desc' };
        ctx?: ServiceContext;
    }): Promise<ServiceOutput<{ items: AuditLogEntry[]; total: number }>> {
        const { actor, logType, filter, sort, ctx } = input;
        return this.runWithLoggingAndValidation({
            methodName: 'listEntries',
            input: {
                actor,
                logType,
                filter: AuditLogEntryFilterSchema.parse(filter ?? {}),
                sort
            },
            schema: ListEntriesInputSchema,
            ctx,
            execute: async (validated) => {
                checkCanViewAuditLogType(actor, validated.logType);
                const result = await this.model.listEntries({
                    ...validated.filter,
                    logType: validated.logType,
                    sort: validated.sort
                });
                // TYPE-WORKAROUND: same DB-model vs @repo/schemas nominal mismatch as recordEntry.
                return result as unknown as { items: AuditLogEntry[]; total: number };
            }
        });
    }

    /**
     * Lists the admin audit entries like {@link listEntries}, with the name and email of who
     * did each one and whether its result is known (HOS-3791).
     *
     * The table has no foreign key to the accounts on purpose, so the people of the page are
     * read apart, in one query.
     *
     * @param input.actor - Actor performing the action. Needs AUDIT_LOG_VIEW.
     * @param input.filter - Optional filters + pagination.
     * @param input.sort - Optional validated sort.
     * @returns The matching page and total count.
     */
    public async listAuditEntries(input: {
        actor: Actor;
        filter?: Partial<AuditLogEntryFilter>;
        sort?: { field: 'loggedAt' | 'severity'; direction: 'asc' | 'desc' };
        ctx?: ServiceContext;
    }): Promise<ServiceOutput<{ items: AuditLogListItem[]; total: number }>> {
        const page = await this.listEntries({ ...input, logType: 'audit' });
        if (page.error) return { error: page.error };
        const { items, total } = page.data;
        return this.runWithLoggingAndValidation({
            methodName: 'listAuditEntries',
            input: { actor: input.actor },
            schema: z.object({}),
            ctx: input.ctx,
            execute: async (_validated, _actor, ctx) => {
                const ids = [...new Set(items.flatMap(({ actorId }) => actorId ?? []))];
                const users = await (this.people ?? mcpActivityModel).findUsers({ ids }, ctx.tx);
                const byId = new Map(users.map((user) => [user.id, user]));
                return {
                    items: items.map((item) => {
                        const person = item.actorId ? byId.get(item.actorId) : undefined;
                        return {
                            ...item,
                            actorName: person?.displayName ?? null,
                            actorEmail: person?.email ?? null,
                            confirmed:
                                item.eventType !== AuditEventType.ADMIN_MUTATION ||
                                typeof item.statusCode === 'number'
                        };
                    }),
                    total
                };
            }
        });
    }

    /**
     * The entities and actions recorded in the last {@link AUDIT_LOG_FACETS_DAYS} days, to
     * fill the filters of the audit list (HOS-3791).
     *
     * @param input.actor - Actor performing the action. Needs AUDIT_LOG_VIEW.
     * @returns The values in use, in alphabetical order.
     */
    public async getAuditFacets(input: {
        actor: Actor;
        ctx?: ServiceContext;
    }): Promise<ServiceOutput<AuditLogFacets>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getAuditFacets',
            input: { actor: input.actor },
            schema: z.object({}),
            ctx: input.ctx,
            authorize: ({ actor }) => checkCanViewAuditLogType(actor, 'audit'),
            execute: async (_validated, _actor, ctx) =>
                this.model.listFacets(
                    {
                        logType: 'audit',
                        since: new Date(Date.now() - AUDIT_LOG_FACETS_DAYS * MS_PER_DAY)
                    },
                    ctx.tx
                )
        });
    }

    /**
     * Deletes entries past the retention window (system operation, no actor).
     * Optional hardening — the table is append-only by default.
     *
     * @param input.retentionDays - Keep entries this many days (default 90).
     * @returns The number of deleted rows.
     */
    public async purgeOld(input?: { retentionDays?: number }): Promise<number> {
        const retentionDays = input?.retentionDays ?? DEFAULT_RETENTION_DAYS;
        const before = new Date(Date.now() - retentionDays * MS_PER_DAY);

        const deleted = await this.model.purgeOlderThan({ before });
        this.logger.info({ deleted, retentionDays }, 'audit_log_entries purge completed');
        return deleted;
    }
    /**
     * Deletes the `admin.mutation` rows older than {@link ADMIN_MUTATION_RETENTION_MONTHS}
     * months, in batches, and nothing of any other event type: money, permissions, accounts
     * and security are never purged here (HOS-3789). Each batch takes the oldest changes, with
     * the two rows of each one. System operation, with no actor.
     *
     * @param input.now - Reference instant (the run's start).
     * @param input.dryRun - Count only.
     * @param input.signal - Stops the run between statements.
     * @param input.deadlineAt - No statement starts after this instant.
     * @returns The cutoff, the counts and whether it stopped early.
     */
    public async purgeAdminMutations(input: {
        readonly now: Date;
        readonly dryRun?: boolean;
        readonly signal?: AbortSignal;
        readonly deadlineAt?: Date;
    }): Promise<PurgeAdminMutationsOutput> {
        const cutoff = new Date(input.now.getTime());
        cutoff.setUTCMonth(cutoff.getUTCMonth() - ADMIN_MUTATION_RETENTION_MONTHS);
        // Without `eventType` the model would delete every family.
        const scope = { before: cutoff, eventType: AuditEventType.ADMIN_MUTATION };
        if (input.dryRun) {
            const wouldDelete = await this.model.countOlderThan(scope);
            return { cutoff, deleted: 0, wouldDelete, stoppedEarly: false };
        }
        let deleted = 0;
        let stoppedEarly = false;
        for (;;) {
            if (
                input.signal?.aborted ||
                (input.deadlineAt && Date.now() >= input.deadlineAt.getTime())
            ) {
                stoppedEarly = true;
                break;
            }
            const batch = await this.model.purgeOlderThan({
                ...scope,
                limit: ADMIN_MUTATION_PURGE_BATCH_SIZE
            });
            deleted += batch;
            if (batch < ADMIN_MUTATION_PURGE_BATCH_SIZE) break;
        }
        this.logger.info(
            { deleted, stoppedEarly, cutoff: cutoff.toISOString() },
            'Admin change register purged'
        );
        return { cutoff, deleted, wouldDelete: 0, stoppedEarly };
    }
}
