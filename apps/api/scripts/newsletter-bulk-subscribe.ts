/**
 * HOS-2940: run from apps/api via `corepack pnpm exec tsx scripts/newsletter-bulk-subscribe.ts`.
 * Defaults to dry-run. Do not apply before Part B is deployed and the owner approves.
 * Uses the operator-provided HOSPEDA_DATABASE_URL; no automatic target selection.
 */
import { initializeDb, NewsletterSubscriberModel } from '@repo/db';
import { NewsletterSubscriberService, runNewsletterBulkSubscribe } from '@repo/service-core';
import { Pool } from 'pg';
import { apiLogger } from '../src/utils/logger.js';

async function main({ args }: { readonly args: readonly string[] }): Promise<void> {
    if (
        args.length > 1 ||
        (args.length === 1 && args[0] !== '--dry-run' && args[0] !== '--apply')
    ) {
        apiLogger.error('Usage: newsletter-bulk-subscribe.ts [--dry-run | --apply]');
        process.exitCode = 2;
        return;
    }
    const connectionString = process.env.HOSPEDA_DATABASE_URL;
    if (!connectionString) throw new Error('HOSPEDA_DATABASE_URL is required');
    const mode = args[0] === '--apply' ? 'apply' : 'dry-run';
    const pool = new Pool({ connectionString });
    try {
        initializeDb(pool);
        const counts = await runNewsletterBulkSubscribe({
            mode,
            model: new NewsletterSubscriberModel(),
            // Insert-only operation does not generate tokens or send email.
            service: new NewsletterSubscriberService({ logger: apiLogger }, { hmacSecret: '' })
        });
        apiLogger.info({ mode, ...counts }, 'Newsletter bulk subscription counts');
        if (counts.failed > 0) process.exitCode = 1;
    } finally {
        await pool.end();
    }
}

void main({ args: process.argv.slice(2) }).catch(() => {
    apiLogger.error(
        'Newsletter bulk subscription failed; verify the database configuration and schema'
    );
    process.exitCode = 1;
});
