/**
 * Historical backfill of outbound integrations (HOS-2780 spec 7.11, AC-19).
 *
 * `pnpm integrations:backfill --client=<slug> [--dry-run]` emits the historical events
 * (`historical: true`, never pushed) through the production translators, in chunks that
 * each hold the relay advisory lock for one transaction. Idempotent: a rerun inserts
 * nothing new. Run with `--dry-run` first to see the counts per event type. The
 * recommended path for large loads (the admin panel runs it in the API process).
 *
 * The root alias expands to the canonical invocation, run from `apps/api`:
 * `pnpm exec tsx scripts/integrations-backfill.ts --client=<slug> [--dry-run]`.
 *
 * The result is printed and written to the audit log (`audit_log_entries`), like a run
 * started from the admin panel; a failed run is audited with its error class and code.
 *
 * Exit codes: 0 done (or dry run), 1 error, 2 refused arguments.
 */
import { resolve } from 'node:path';
import { config as loadEnv } from 'dotenv';
import { parseIntegrationBackfillArgs } from '../src/services/integration/integration-backfill.args.js';

/** Runs the backfill for the client named on the command line. */
async function main(): Promise<void> {
    const parsed = parseIntegrationBackfillArgs({ argv: process.argv.slice(2) });
    if (!parsed.ok) {
        console.error(parsed.reason);
        process.exitCode = 2;
        return;
    }
    loadEnv({ path: resolve(import.meta.dirname, '..', '.env.local'), quiet: true });
    const envModule = await import('../src/utils/env.js');
    envModule.validateApiEnv();
    const [
        { Pool },
        { initializeDb },
        serviceCore,
        { PermissionEnum },
        translatorDepsModule,
        auditLoggerModule,
        backfillAudit,
        { apiLogger }
    ] = await Promise.all([
        import('pg'),
        import('@repo/db'),
        import('@repo/service-core'),
        import('@repo/schemas'),
        import('../src/services/integration/integration-translator-deps.js'),
        import('../src/utils/audit-logger.js'),
        import('../src/services/integration/integration-backfill-audit.js'),
        import('../src/utils/logger.js')
    ]);
    const pool = new Pool({ connectionString: envModule.env.HOSPEDA_DATABASE_URL });
    const actor = serviceCore.createSystemActor({
        jobId: 'integrations-backfill',
        permissions: [PermissionEnum.INTEGRATION_CLIENT_MANAGE]
    });
    // The API registers a fire-and-forget persister at startup; the script keeps every
    // insert and waits for them before closing the pool.
    const auditWrites: Promise<unknown>[] = [];
    const audit = (input: {
        readonly statusCode: number;
        readonly result: ReturnType<typeof backfillAudit.summarizeIntegrationBackfillError>;
    }) =>
        backfillAudit.auditIntegrationBackfill({
            actorId: actor.id,
            actorRole: actor.roles.join(','),
            method: 'SCRIPT',
            path: 'pnpm integrations:backfill',
            statusCode: input.statusCode,
            target: { clientSlug: parsed.value.clientSlug },
            fieldNames: ['client', 'dryRun'],
            // A failed run does not say on its own whether it was a dry one.
            result: { ...input.result, dryRun: parsed.value.dryRun }
        });
    try {
        initializeDb(pool);
        const auditService = new serviceCore.AuditLogEntryService({ logger: apiLogger });
        auditLoggerModule.registerAuditLogPersister((record) => {
            auditWrites.push(auditService.recordEntry({ data: record }));
        });
        const report = await serviceCore.runIntegrationClientBackfill({
            actor,
            client: { clientSlug: parsed.value.clientSlug },
            input: { dryRun: parsed.value.dryRun },
            deps: {
                clock: { now: () => new Date() },
                translatorDeps: translatorDepsModule.buildIntegrationTranslatorDeps()
            }
        });
        audit({
            statusCode: 200,
            result: backfillAudit.summarizeIntegrationBackfillReport({ report })
        });
        console.info(JSON.stringify(report, null, 2));
    } catch (error) {
        audit({
            statusCode: 500,
            result: backfillAudit.summarizeIntegrationBackfillError({ error })
        });
        console.error(
            JSON.stringify({
                errorClass: error instanceof Error ? error.name : 'UnknownError',
                ...(error instanceof serviceCore.ServiceError ? { code: error.code } : {}),
                message: error instanceof Error ? error.message : 'Unknown error'
            })
        );
        process.exitCode = 1;
    } finally {
        const written = await Promise.allSettled(auditWrites);
        if (written.some((outcome) => outcome.status === 'rejected')) {
            console.error('The audit entry of this run could not be written.');
        }
        await pool.end();
    }
}

main().catch((error: unknown) => {
    console.error(
        JSON.stringify({
            errorClass: error instanceof Error ? error.name : 'UnknownError',
            message: error instanceof Error ? error.message : 'Unknown error'
        })
    );
    process.exitCode = 1;
});
