/**
 * The audit record of a historical backfill run (HOS-2780 spec 7.11, section 9).
 *
 * The admin route and the `pnpm integrations:backfill` script both record the run's
 * RESULT in the audit log: inserted and skipped per event type, quarantined and
 * deferred counts, and how many rows of each table could not be translated. A real run
 * started from the admin panel goes on in the background, so its audit entry is written
 * when it ends; that entry is where the operator reads the result.
 *
 * @module services/integration/integration-backfill-audit
 */

import type { IntegrationBackfillReport } from '@repo/schemas';
import { AuditEventType, auditLog, type IntegrationAuditTarget } from '../../utils/audit-logger';

/** The result of a backfill as the audit log keeps it: counts only, never row ids. */
export interface IntegrationBackfillAuditResult {
    readonly outcome: 'completed' | 'failed';
    /** The background run, when the run was started from the admin route. */
    readonly runId?: string;
    readonly clientId?: string;
    readonly dryRun?: boolean;
    readonly inserted?: number;
    readonly skipped?: number;
    readonly quarantined?: number;
    readonly deferred?: number;
    readonly byType?: IntegrationBackfillReport['byType'];
    /** Untranslatable rows per source table. */
    readonly failuresByTable?: Readonly<Record<string, number>>;
    /** A failed run: the error class and code, never its message (it can carry values). */
    readonly errorClass?: string;
    readonly errorCode?: string;
}

/**
 * The audit result of a finished backfill.
 *
 * @param input - The report and, for a background run, its id.
 * @returns The counts the audit entry carries.
 */
export function summarizeIntegrationBackfillReport(input: {
    readonly report: IntegrationBackfillReport;
    readonly runId?: string;
}): IntegrationBackfillAuditResult {
    const failuresByTable: Record<string, number> = {};
    for (const failure of input.report.failures) {
        failuresByTable[failure.table] = (failuresByTable[failure.table] ?? 0) + 1;
    }
    return {
        outcome: 'completed',
        ...(input.runId ? { runId: input.runId } : {}),
        clientId: input.report.clientId,
        dryRun: input.report.dryRun,
        inserted: input.report.inserted,
        skipped: input.report.skipped,
        quarantined: input.report.quarantined,
        deferred: input.report.deferred,
        byType: input.report.byType,
        failuresByTable
    };
}

/**
 * The audit result of a backfill that threw.
 *
 * @param input - The error and, for a background run, its id.
 * @returns The error class and code, never the message.
 */
export function summarizeIntegrationBackfillError(input: {
    readonly error: unknown;
    readonly runId?: string;
}): IntegrationBackfillAuditResult {
    const code =
        typeof input.error === 'object' && input.error !== null && 'code' in input.error
            ? input.error.code
            : undefined;
    return {
        outcome: 'failed',
        ...(input.runId ? { runId: input.runId } : {}),
        errorClass: input.error instanceof Error ? input.error.name : 'UnknownError',
        ...(typeof code === 'string' ? { errorCode: code } : {})
    };
}

/**
 * Writes the audit entry of a backfill run with its result.
 *
 * @param input - Who ran it, the request (or script) it came from, the status it
 *   ended with, the client, the names of the fields sent and the result.
 */
export function auditIntegrationBackfill(input: {
    readonly actorId: string;
    readonly actorRole: string;
    readonly method: string;
    readonly path: string;
    readonly statusCode: number;
    readonly target: IntegrationAuditTarget;
    readonly fieldNames: readonly string[];
    readonly result: IntegrationBackfillAuditResult;
}): void {
    auditLog({
        auditEvent: AuditEventType.ROUTE_MUTATION,
        actorId: input.actorId,
        actorRole: input.actorRole,
        method: input.method,
        path: input.path,
        statusCode: input.statusCode,
        target: input.target,
        fieldNames: input.fieldNames,
        result: input.result
    });
}
