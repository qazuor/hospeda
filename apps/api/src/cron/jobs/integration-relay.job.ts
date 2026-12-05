/**
 * Integration relay (HOS-2780 spec 7.1; D-1, D-3).
 *
 * Every minute. In HOS-2780 PR 1 the relay runs ONLY its translate step: under the
 * relay advisory lock it reads the committed `integration_fact` rows in commit-safe
 * order, runs the translator registry (empty until PR 2/3, so every fact is consumed
 * with zero events), writes the resulting events with their final `seq` and deletes
 * the facts. Fan-out and push delivery are steps 2 and 3, added by PR 4.
 *
 * After translating it reads the backlog and warns when the oldest untranslated fact
 * is older than 10 minutes: a long transaction anywhere in the cluster holds the
 * snapshot xmin back and delays (never loses) events (spec 7.2). A quarantined draft
 * is logged as an error with Sentry capture: it is stored and never delivered.
 *
 * A dry run translates nothing and only reports the backlog.
 *
 * @module cron/jobs/integration-relay
 */

import type { IntegrationFactBacklog } from '@repo/db';
import type { TranslateIntegrationFactsResult } from '@repo/service-core';
import type { CronJobContext, CronJobDefinition, CronJobResult } from '../types.js';

/** The relay runs every minute (D-3). */
export const INTEGRATION_RELAY_SCHEDULE = '* * * * *';

/** Dependencies of the relay run; tests inject fakes. */
export interface IntegrationRelayDeps {
    /** Runs one translate step with the production registry. */
    readonly translate: () => Promise<TranslateIntegrationFactsResult>;
    /** Reads the untranslated-fact backlog. */
    readonly readBacklog: () => Promise<IntegrationFactBacklog>;
    /** Age past which the backlog is warned about, in ms. */
    readonly lagWarningMs: number;
}

/** Builds the production dependencies. Lazy imports keep the DB singleton out of module load. */
async function buildDefaultDeps(): Promise<IntegrationRelayDeps> {
    const [
        {
            INTEGRATION_RELAY_LAG_WARNING_MS,
            createIntegrationTranslatorRegistry,
            translateIntegrationFacts
        },
        { integrationFactModel }
    ] = await Promise.all([import('@repo/service-core'), import('@repo/db')]);
    return {
        translate: () => translateIntegrationFacts(createIntegrationTranslatorRegistry()),
        readBacklog: () => integrationFactModel.readBacklog(),
        lagWarningMs: INTEGRATION_RELAY_LAG_WARNING_MS
    };
}

/** Result helper. */
function result(input: {
    readonly ctx: CronJobContext;
    readonly success: boolean;
    readonly message: string;
    readonly processed: number;
    readonly errors: number;
    readonly details?: Record<string, unknown>;
}): CronJobResult {
    return {
        success: input.success,
        message: input.message,
        processed: input.processed,
        errors: input.errors,
        durationMs: Date.now() - input.ctx.startedAt.getTime(),
        details: input.details
    };
}

/** Logs the backlog and warns when its oldest fact is older than the threshold. */
function reportBacklog(input: {
    readonly ctx: CronJobContext;
    readonly backlog: IntegrationFactBacklog;
    readonly lagWarningMs: number;
}): { readonly pending: number; readonly oldestFactAgeMs: number | null } {
    const oldestFactAgeMs = input.backlog.oldestCapturedAt
        ? Math.max(0, input.ctx.startedAt.getTime() - input.backlog.oldestCapturedAt.getTime())
        : null;
    if (oldestFactAgeMs !== null && oldestFactAgeMs > input.lagWarningMs) {
        input.ctx.logger.warn(
            'Integration relay: the oldest untranslated fact is older than the lag threshold; a long transaction may be holding the snapshot xmin back',
            {
                pending: input.backlog.pending,
                oldestFactAgeMs,
                lagWarningMs: input.lagWarningMs
            }
        );
    }
    return { pending: input.backlog.pending, oldestFactAgeMs };
}

/**
 * Builds the relay job. Exported so tests can inject the dependencies.
 *
 * @param input - `{ buildDeps }`, the dependency factory (defaults to production).
 * @returns The job definition.
 */
export function createIntegrationRelayJob(
    input: { readonly buildDeps?: () => Promise<IntegrationRelayDeps> } = {}
): CronJobDefinition {
    const buildDeps = input.buildDeps ?? buildDefaultDeps;
    return {
        name: 'integration-relay',
        description:
            'Translate committed integration facts into integration events in commit-safe order (HOS-2780); fan-out and delivery arrive in a later step',
        schedule: INTEGRATION_RELAY_SCHEDULE,
        enabled: true,
        timeoutMs: 55_000,
        handler: async (ctx) => {
            try {
                const deps = await buildDeps();

                if (ctx.dryRun) {
                    const backlog = reportBacklog({
                        ctx,
                        backlog: await deps.readBacklog(),
                        lagWarningMs: deps.lagWarningMs
                    });
                    return result({
                        ctx,
                        success: true,
                        message: `Dry run - ${backlog.pending} integration facts pending, nothing translated`,
                        processed: 0,
                        errors: 0,
                        details: { dryRun: true, ...backlog }
                    });
                }

                const translated = await deps.translate();
                for (const entry of translated.quarantined) {
                    ctx.logger.error(
                        'Integration relay: an event draft failed validation and was quarantined',
                        { naturalKey: entry.naturalKey, type: entry.type, reason: entry.reason },
                        { capture: true }
                    );
                }
                const backlog = reportBacklog({
                    ctx,
                    backlog: await deps.readBacklog(),
                    lagWarningMs: deps.lagWarningMs
                });
                const details = {
                    facts: translated.facts,
                    untranslated: translated.untranslated,
                    drafts: translated.drafts,
                    inserted: translated.inserted,
                    skipped: translated.skipped,
                    quarantined: translated.quarantined.length,
                    ...backlog
                };
                ctx.logger.info('Integration relay translate step completed', details);
                return result({
                    ctx,
                    success: true,
                    message: `Translated ${translated.facts} facts into ${translated.inserted} events (${translated.quarantined.length} quarantined, ${translated.skipped} duplicates)`,
                    processed: translated.facts,
                    errors: translated.quarantined.length,
                    details
                });
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                ctx.logger.error('Integration relay failed', { error: message }, { capture: true });
                return result({ ctx, success: false, message, processed: 0, errors: 1 });
            }
        }
    };
}

/** The registered relay job. */
export const integrationRelayJob: CronJobDefinition = createIntegrationRelayJob();
