/**
 * Historical backfill of outbound integrations (HOS-2780 spec 7.11, AC-19).
 *
 * `pnpm integrations:backfill --client=<slug> [--dry-run]` emits the historical events
 * (`historical: true`, never pushed) through the production translators, under the
 * relay advisory lock. Idempotent: a rerun inserts nothing new. Run with `--dry-run`
 * first to see the counts per event type.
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
    const [{ Pool }, { initializeDb }, serviceCore, { PermissionEnum }, translatorDepsModule] =
        await Promise.all([
            import('pg'),
            import('@repo/db'),
            import('@repo/service-core'),
            import('@repo/schemas'),
            import('../src/services/integration/integration-translator-deps.js')
        ]);
    const pool = new Pool({ connectionString: envModule.env.HOSPEDA_DATABASE_URL });
    try {
        initializeDb(pool);
        const report = await serviceCore.runIntegrationClientBackfill({
            actor: serviceCore.createSystemActor({
                jobId: 'integrations-backfill',
                permissions: [PermissionEnum.INTEGRATION_CLIENT_MANAGE]
            }),
            client: { clientSlug: parsed.value.clientSlug },
            input: { dryRun: parsed.value.dryRun },
            deps: {
                clock: { now: () => new Date() },
                translatorDeps: translatorDepsModule.buildIntegrationTranslatorDeps()
            }
        });
        console.info(JSON.stringify(report, null, 2));
    } catch (error) {
        console.error(
            JSON.stringify({
                errorClass: error instanceof Error ? error.name : 'UnknownError',
                ...(error instanceof serviceCore.ServiceError ? { code: error.code } : {}),
                message: error instanceof Error ? error.message : 'Unknown error'
            })
        );
        process.exitCode = 1;
    } finally {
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
