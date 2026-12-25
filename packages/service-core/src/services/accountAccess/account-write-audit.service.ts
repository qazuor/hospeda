/**
 * The register of every write made from the web on an account (HOS-354 §6.5).
 *
 * One row per write in `audit_log_entries`, in its own family (`log_type = 'account'`),
 * so the admin audit and security viewers, which filter by family, are not flooded.
 * `actor_id` is the person who did it and `subject_id` the account it was done in.
 *
 * It never receives values: the caller hands over field NAMES only.
 *
 * @module services/accountAccess/account-write-audit
 */

import { type AuditLogEntryModel, auditLogEntryModel } from '@repo/db';
import type { ServiceLogger } from '../../utils/service-logger.js';

/** Family of these rows. */
export const ACCOUNT_WRITE_LOG_TYPE = 'account';

/** Event type of these rows. */
export const ACCOUNT_WRITE_EVENT_TYPE = 'account.write';

/** Months a row is kept (HOS-354 OQ-2). */
export const ACCOUNT_WRITE_RETENTION_MONTHS = 12;

/** Rows deleted per statement by the purge. */
export const ACCOUNT_WRITE_PURGE_BATCH_SIZE = 1000;

/** Most field names stored for one write, and the longest one. */
const MAX_FIELDS = 100;
const MAX_FIELD_LENGTH = 64;

/** One write, as the API observed it. */
export interface AccountWrite {
    /** The person who did it. */
    readonly actorId: string;
    /** The account it was done in. */
    readonly subjectId: string;
    /** The access session, when an operator did it inside that account. */
    readonly accessSessionId?: string;
    readonly method: string;
    /** Request path, already free of secrets. */
    readonly path: string;
    /** Route pattern (`/venues/:id/menu`). */
    readonly route: string;
    /** Id of the resource, when the path names one. */
    readonly targetId?: string;
    /** Names of the fields sent. Never their values. */
    readonly fields: readonly string[];
    /** Status answered; omit it when the write has not run yet. */
    readonly statusCode?: number;
}

/** Outcome of {@link AccountWriteAuditService.purgeExpired}. */
export interface PurgeAccountWritesOutput {
    readonly cutoff: Date;
    readonly deleted: number;
    /** Rows a dry run would delete; `0` on a real run. */
    readonly wouldDelete: number;
    /** The run stopped before the end; the rows left go on the next run. */
    readonly stoppedEarly: boolean;
}

/**
 * Writes and purges the account write register. System operations, with no actor of
 * their own: the API middleware and the retention cron are the only callers.
 */
export class AccountWriteAuditService {
    private readonly logger: ServiceLogger;
    private readonly model: AuditLogEntryModel;

    constructor(input: { readonly logger: ServiceLogger; readonly model?: AuditLogEntryModel }) {
        this.logger = input.logger;
        this.model = input.model ?? auditLogEntryModel;
    }

    /**
     * Records one write.
     *
     * @param write - The write; without `statusCode` when it has not run yet.
     * @returns `{ id }` of the row.
     * @throws The driver error. A caller that must not run an unrecorded write lets it stop it.
     */
    async record(write: AccountWrite): Promise<{ readonly id: string }> {
        const fields = write.fields
            .slice(0, MAX_FIELDS)
            .map((field) => field.slice(0, MAX_FIELD_LENGTH));
        const row = await this.model.createQuiet({
            logType: ACCOUNT_WRITE_LOG_TYPE,
            eventType: ACCOUNT_WRITE_EVENT_TYPE,
            severity: 'info',
            actorId: write.actorId,
            subjectId: write.subjectId,
            accessSessionId: write.accessSessionId ?? null,
            targetId: write.targetId ?? null,
            method: write.method,
            path: write.path,
            statusCode: write.statusCode ?? null,
            message: `${write.method} ${write.route}`,
            data: { route: write.route, fields },
            loggedAt: new Date()
        });
        return { id: row.id };
    }

    /**
     * Stamps the result of a write recorded before it ran.
     *
     * @param input.id - The row from {@link record}.
     * @param input.statusCode - Status the operation answered with.
     */
    async finish(input: { readonly id: string; readonly statusCode: number }): Promise<void> {
        await this.model.setStatusCodeQuiet(input);
    }

    /**
     * Deletes the rows older than {@link ACCOUNT_WRITE_RETENTION_MONTHS} months, in
     * batches, and nothing of any other family. Idempotent.
     *
     * @param input.now - Reference instant (the run's start).
     * @param input.dryRun - Count only.
     * @param input.signal - Stops the run between statements.
     * @param input.deadlineAt - No statement starts after this instant.
     * @param input.batchSize - Rows per statement (injectable for tests).
     * @returns The cutoff, the counts and whether it stopped early.
     */
    async purgeExpired(input: {
        readonly now: Date;
        readonly dryRun?: boolean;
        readonly signal?: AbortSignal;
        readonly deadlineAt?: Date;
        readonly batchSize?: number;
    }): Promise<PurgeAccountWritesOutput> {
        const cutoff = new Date(input.now.getTime());
        cutoff.setUTCMonth(cutoff.getUTCMonth() - ACCOUNT_WRITE_RETENTION_MONTHS);
        const scope = { before: cutoff, eventType: ACCOUNT_WRITE_EVENT_TYPE };
        if (input.dryRun) {
            const wouldDelete = await this.model.countOlderThan(scope);
            return { cutoff, deleted: 0, wouldDelete, stoppedEarly: false };
        }
        const limit = input.batchSize ?? ACCOUNT_WRITE_PURGE_BATCH_SIZE;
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
            const batch = await this.model.purgeOlderThan({ ...scope, limit });
            deleted += batch;
            if (batch < limit) break;
        }
        this.logger.info(
            { deleted, stoppedEarly, cutoff: cutoff.toISOString() },
            'Account write register purged'
        );
        return { cutoff, deleted, wouldDelete: 0, stoppedEarly };
    }
}
