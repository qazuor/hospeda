/**
 * Integration relay (HOS-2780 spec 7.1; D-1, D-3).
 *
 * Every minute. Until HOS-2780 PR 4 the relay runs ONLY its translate step: under
 * the relay advisory lock it reads the committed facts of the tables that have a
 * translator, in commit-safe order, translates each in its own savepoint, writes the
 * events with their final `seq` and deletes the translated facts. By D-10 a table is
 * captured only once its translator ships: PR 2 registers the non-billing tables
 * (users, listings, partners, trials, catalog), PR 3 the billing ones. The
 * translators receive the web's public URLs and the partner page entitlement from
 * `buildIntegrationTranslatorDeps`.
 *
 * Since PR 4 the run then pushes (`integration-relay-push.ts`, spec 7.6): fan-out
 * creates one delivery per active client with a webhook and per subscribed,
 * non-historical, non-quarantined event; delivery claims due rows (`SKIP LOCKED` and
 * a lease), POSTs the signed envelope and records the outcome with its backoff. The
 * kill switch `HOSPEDA_INTEGRATIONS_RELAY_ENABLED=false` skips the push only.
 *
 * After translating it reads the backlog per table. It warns when the oldest fact of
 * a table WITH a translator is older than 10 minutes: a long transaction anywhere in
 * the cluster holds the snapshot xmin back and delays (never loses) events (spec
 * 7.2). Facts of tables without a translator are waiting by design: they are
 * reported per table in the run details and in that warning, and never trigger it.
 * A quarantined draft and a failed fact are each logged as an error with Sentry
 * capture.
 *
 * The translate step only TRIES the relay lock (a run that does not get it reports
 * `skipped: lock_held`), and the run's signal and deadline stop it between facts:
 * the facts already done are committed. Delivery does not depend on that lock: a
 * `lock_held` run still pushes (fan-out tries the lock itself and skips; delivery
 * is guarded by `SKIP LOCKED` and its lease). With the push enabled, translation
 * stops `INTEGRATION_PUSH_BUDGET_MS` before the deadline so the push keeps its slice.
 *
 * A dry run translates nothing and only reports the backlog.
 *
 * @module cron/jobs/integration-relay
 */

import type { IntegrationFactBacklog, IntegrationFactTableBacklog } from '@repo/db';
import type { TranslateIntegrationFactsResult } from '@repo/service-core';
import type { CronJobContext, CronJobDefinition, CronJobResult } from '../types.js';
import {
    buildIntegrationPushDeps,
    INTEGRATION_PUSH_BUDGET_MS,
    type IntegrationRelayPushDeps,
    runIntegrationPushStep
} from './integration-relay-push.js';

/** The relay runs every minute (D-3). */
export const INTEGRATION_RELAY_SCHEDULE = '* * * * *';

/** Dependencies of the relay run; tests inject fakes. */
export interface IntegrationRelayDeps {
    /** Runs one translate step with the production registry. */
    readonly translate: (input: {
        readonly signal?: AbortSignal;
        readonly deadlineAt?: Date;
    }) => Promise<TranslateIntegrationFactsResult>;
    /** Reads the untranslated-fact backlog, per table. */
    readonly readBacklog: () => Promise<IntegrationFactBacklog>;
    /** Cheap probe: the oldest pending fact of the registered tables. */
    readonly readOldestPending: () => Promise<Date | null>;
    /** The tables the production registry has a translator for. */
    readonly registeredTables: readonly string[];
    /** Age past which the backlog is warned about, in ms. */
    readonly lagWarningMs: number;
    /** Fan-out and delivery; null (or absent) when the kill switch stops the push. */
    readonly push?: IntegrationRelayPushDeps | null;
}

/** Builds the production dependencies. Lazy imports keep the DB singleton out of module load. */
async function buildDefaultDeps(): Promise<IntegrationRelayDeps> {
    const [
        {
            INTEGRATION_RELAY_LAG_WARNING_MS,
            createIntegrationTranslatorRegistry,
            deliverIntegrationEvents,
            fanOutIntegrationDeliveries,
            registeredIntegrationTables,
            translateIntegrationFacts
        },
        { integrationFactModel },
        { buildIntegrationTranslatorDeps },
        { env },
        { integrationVault }
    ] = await Promise.all([
        import('@repo/service-core'),
        import('@repo/db'),
        import('../../services/integration/integration-translator-deps.js'),
        import('../../utils/env.js'),
        import('../../utils/integration-vault.js')
    ]);
    // The system clock is injected here, at the composition root; tests inject theirs.
    const clock = { now: () => new Date() };
    const production = createIntegrationTranslatorRegistry(buildIntegrationTranslatorDeps());
    const registeredTables = registeredIntegrationTables({ registry: production.registry });
    return {
        translate: ({ signal, deadlineAt }) =>
            translateIntegrationFacts({ ...production, signal, deadlineAt }),
        readBacklog: () => integrationFactModel.readBacklog(),
        readOldestPending: () =>
            integrationFactModel.readOldestPending({ tables: registeredTables }),
        registeredTables,
        lagWarningMs: INTEGRATION_RELAY_LAG_WARNING_MS,
        push: buildIntegrationPushDeps({
            enabled: env.HOSPEDA_INTEGRATIONS_RELAY_ENABLED,
            clock,
            vault: integrationVault,
            nodeEnv: env.NODE_ENV,
            fanOutIntegrationDeliveries,
            deliverIntegrationEvents
        })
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

/** One table's backlog as reported in the run details. */
interface ReportedTableBacklog {
    readonly tableName: string;
    readonly pending: number;
    readonly failed: number;
    readonly oldestFactAgeMs: number | null;
}

/** What {@link reportBacklog} returns into the run details. */
interface ReportedBacklog {
    /** Facts waiting on a table with a translator: the real lag. */
    readonly pending: number;
    readonly oldestFactAgeMs: number | null;
    /** Facts marked failed, all tables. */
    readonly failedFacts: number;
    /** Facts waiting on a table with no translator yet, per table. */
    readonly withoutTranslator: readonly ReportedTableBacklog[];
}

function ageMs(input: { readonly ctx: CronJobContext; readonly at: Date | null }): number | null {
    return input.at ? Math.max(0, input.ctx.startedAt.getTime() - input.at.getTime()) : null;
}

function reportTable(input: {
    readonly ctx: CronJobContext;
    readonly row: IntegrationFactTableBacklog;
}): ReportedTableBacklog {
    return {
        tableName: input.row.tableName,
        pending: input.row.pending,
        failed: input.row.failed,
        oldestFactAgeMs: ageMs({ ctx: input.ctx, at: input.row.oldestCapturedAt })
    };
}

/**
 * Splits the backlog into the tables with a translator (lag) and without one
 * (waiting by design), and warns when the oldest translatable fact is older than
 * the threshold.
 */
function reportBacklog(input: {
    readonly ctx: CronJobContext;
    readonly backlog: IntegrationFactBacklog;
    readonly registeredTables: readonly string[];
    readonly lagWarningMs: number;
}): ReportedBacklog {
    const registered = new Set(input.registeredTables);
    const translatable = input.backlog.byTable
        .filter((row) => registered.has(row.tableName))
        .map((row) => reportTable({ ctx: input.ctx, row }));
    const withoutTranslator = input.backlog.byTable
        .filter((row) => !registered.has(row.tableName) && (row.pending > 0 || row.failed > 0))
        .map((row) => reportTable({ ctx: input.ctx, row }));
    const ages = translatable
        .map((row) => row.oldestFactAgeMs)
        .filter((age): age is number => age !== null);
    const report: ReportedBacklog = {
        pending: translatable.reduce((sum, row) => sum + row.pending, 0),
        oldestFactAgeMs: ages.length > 0 ? Math.max(...ages) : null,
        failedFacts: input.backlog.failed,
        withoutTranslator
    };
    if (report.oldestFactAgeMs !== null && report.oldestFactAgeMs > input.lagWarningMs) {
        input.ctx.logger.warn(
            'Integration relay: the oldest untranslated fact is older than the lag threshold; a long transaction may be holding the snapshot xmin back',
            {
                pending: report.pending,
                oldestFactAgeMs: report.oldestFactAgeMs,
                lagWarningMs: input.lagWarningMs,
                byTable: translatable,
                withoutTranslator
            }
        );
    }
    return report;
}

/** The backlog report of an idle run: nothing read, nothing known to be pending. */
const IDLE_BACKLOG: ReportedBacklog = {
    pending: 0,
    oldestFactAgeMs: null,
    failedFacts: 0,
    withoutTranslator: []
};

/**
 * Reports the backlog without making an idle run pay for it (D-10). When the read
 * returned facts, the full per-table count runs. When it returned none: with no
 * registered table there is nothing to look at (no table is captured either); else
 * one cheap probe of the oldest pending fact decides, and only a lagging one (a long
 * transaction holding the xmin back) triggers the full count and the warning.
 */
async function idleAwareBacklog(input: {
    readonly ctx: CronJobContext;
    readonly deps: IntegrationRelayDeps;
    readonly factsRead: number;
}): Promise<ReportedBacklog> {
    const { ctx, deps } = input;
    const full = async () =>
        reportBacklog({
            ctx,
            backlog: await deps.readBacklog(),
            registeredTables: deps.registeredTables,
            lagWarningMs: deps.lagWarningMs
        });
    if (input.factsRead > 0) return full();
    if (deps.registeredTables.length === 0) return IDLE_BACKLOG;
    const age = ageMs({ ctx, at: await deps.readOldestPending() });
    if (age !== null && age > deps.lagWarningMs) return full();
    return { ...IDLE_BACKLOG, oldestFactAgeMs: age };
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
            'Translate committed integration facts into integration events in commit-safe order, then fan them out to subscribed clients and push signed webhook deliveries with retries (HOS-2780); HOSPEDA_INTEGRATIONS_RELAY_ENABLED=false stops the push only',
        schedule: INTEGRATION_RELAY_SCHEDULE,
        enabled: true,
        // NOT `exclusive`: mp-cron-stagger.guard.test.ts reserves `exclusive` for jobs
        // that call Mercado Pago and fails a "stale exclusive" elsewhere. Overlap is
        // handled here instead: the translate step only TRIES the relay lock (an
        // overlapping run skips at once and releases its connection), and the run's
        // signal and deadline, which the runner sets for every job, stop it between
        // facts before the timeout abandons it.
        timeoutMs: 55_000,
        handler: async (ctx) => {
            try {
                const deps = await buildDeps();

                if (ctx.dryRun) {
                    const backlog = reportBacklog({
                        ctx,
                        backlog: await deps.readBacklog(),
                        registeredTables: deps.registeredTables,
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

                const push = deps.push ?? null;
                const translateDeadline =
                    ctx.deadlineAt && push
                        ? new Date(ctx.deadlineAt.getTime() - INTEGRATION_PUSH_BUDGET_MS)
                        : ctx.deadlineAt;
                const translated = await deps.translate({
                    ...(ctx.signal ? { signal: ctx.signal } : {}),
                    ...(translateDeadline ? { deadlineAt: translateDeadline } : {})
                });
                if (translated.skippedReason === 'lock_held') {
                    ctx.logger.info(
                        'Integration relay: translate skipped, another run holds the relay lock; pushing anyway'
                    );
                    const pushed = await runIntegrationPushStep({ ctx, push });
                    return result({
                        ctx,
                        success: true,
                        message: 'Translate skipped: lock_held',
                        processed: 0,
                        errors: pushed.errors,
                        details: { skipped: 'lock_held', ...pushed.report }
                    });
                }
                for (const entry of translated.quarantined) {
                    ctx.logger.error(
                        'Integration relay: an event draft failed validation and was quarantined',
                        { naturalKey: entry.naturalKey, type: entry.type, reason: entry.reason },
                        { capture: true }
                    );
                }
                for (const entry of translated.failed) {
                    ctx.logger.error(
                        'Integration relay: a translator failed; the fact is kept and marked failed',
                        { factId: entry.factId, tableName: entry.tableName, reason: entry.reason },
                        { capture: true }
                    );
                }
                const backlog = await idleAwareBacklog({ ctx, deps, factsRead: translated.facts });
                const pushed = await runIntegrationPushStep({ ctx, push });
                const details = {
                    stoppedEarly: translated.stoppedEarly,
                    facts: translated.facts,
                    translated: translated.translated,
                    failed: translated.failed.length,
                    drafts: translated.drafts,
                    inserted: translated.inserted,
                    skipped: translated.skipped,
                    quarantined: translated.quarantined.length,
                    ...backlog,
                    ...pushed.report
                };
                ctx.logger.info('Integration relay run completed', details);
                return result({
                    ctx,
                    success: true,
                    message: `Translated ${translated.translated} facts into ${translated.inserted} events (${translated.failed.length} failed, ${translated.quarantined.length} quarantined, ${translated.skipped} duplicates)`,
                    processed: translated.translated,
                    errors:
                        translated.quarantined.length + translated.failed.length + pushed.errors,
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
