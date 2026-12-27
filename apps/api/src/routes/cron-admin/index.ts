/**
 * Admin Cron Job Routes
 *
 * Provides admin-authenticated endpoints for viewing and manually triggering
 * registered cron jobs. These routes require admin-level access and use the
 * SYSTEM_MAINTENANCE_MODE permission. They also accept the ops service token
 * (HOS-4504), which no other route does.
 *
 * Routes:
 * - GET  /api/v1/admin/cron           - List all registered cron jobs
 * - POST /api/v1/admin/cron/:jobName  - Manually trigger a cron job
 *
 * @module routes/cron-admin
 */

import {
    type CronCategory,
    CronJobsAdminListSchema,
    type CronRunStatus,
    createBooleanQueryParamWithDefault,
    PermissionEnum
} from '@repo/schemas';
import { CronRunService } from '@repo/service-core';
import { MARKET_TIMEZONE } from '@repo/utils';
import { CronExpressionParser } from 'cron-parser';
import cronstrue from 'cronstrue/i18n.js';
import type { Context } from 'hono';
import { z } from 'zod';
import { cronJobs, getCronJob } from '../../cron/registry';
import { runCronJob } from '../../cron/run-cron-job';
import { CRON_SCHEDULES } from '../../cron/schedules.manifest';
import { OPS_TOKEN_TRIGGER, opsTokenAuth } from '../../middlewares/ops-token-auth';
import type { AppBindings } from '../../types';
import { getActorFromContext } from '../../utils/actor';
import { createRouter } from '../../utils/create-app';
import { apiLogger } from '../../utils/logger';
import { createAdminRoute } from '../../utils/route-factory';
import { cronRunSummaryRoute, getCronRunByIdRoute, listCronRunsRoute } from './runs';

// ─── Response Schemas ────────────────────────────────────────────────────────

/** Enriched cron jobs list response (name + displayName + category + last/next run). */
const cronJobsListDataSchema = CronJobsAdminListSchema;

/** Lazy singleton for the cron-run service (last-run lookups). */
const cronRunService = (() => {
    let instance: CronRunService | null = null;
    return () => {
        if (!instance) {
            instance = new CronRunService({ logger: apiLogger });
        }
        return instance;
    };
})();

/** Presentation metadata (displayName + category) keyed by job name. */
const cronMetaByName = new Map(CRON_SCHEDULES.map((entry) => [entry.name, entry]));

/** Renders a cron expression in human-readable Spanish; falls back to the raw expr. */
const humanizeSchedule = (expr: string): string => {
    try {
        return cronstrue.toString(expr, { locale: 'es', use24HourTimeFormat: true });
    } catch {
        return expr;
    }
};

/**
 * Computes the next run for an enabled job; null when disabled or unparseable.
 * Read on the market wall clock, the zone the scheduler registers every job in
 * (HOS-1424).
 */
const computeNextRun = (expr: string, enabled: boolean): string | null => {
    if (!enabled) return null;
    try {
        return CronExpressionParser.parse(expr, { tz: MARKET_TIMEZONE })
            .next()
            .toDate()
            .toISOString();
    } catch {
        return null;
    }
};

/**
 * Schema for the cron job execution result response data
 */
const cronJobExecutionDataSchema = z.object({
    success: z.boolean(),
    message: z.string(),
    processed: z.number(),
    errors: z.number(),
    durationMs: z.number(),
    details: z.record(z.string(), z.unknown()).optional(),
    jobName: z.string(),
    dryRun: z.boolean(),
    executedAt: z.string()
});

const cronJobAcceptedDataSchema = z.object({
    accepted: z.literal(true),
    runId: z.string(),
    jobName: z.string(),
    dryRun: z.boolean(),
    executedAt: z.string()
});
const cronJobTriggerResponseSchema = z.union([
    cronJobExecutionDataSchema,
    cronJobAcceptedDataSchema
]);

// ─── Route Handlers ──────────────────────────────────────────────────────────

/**
 * Handler for listing all registered cron jobs.
 * Extracted for testing purposes.
 *
 * @returns Object containing all registered cron jobs with metadata
 */
export const listCronJobsHandler = async (
    c: Context<AppBindings>
): Promise<z.infer<typeof cronJobsListDataSchema>> => {
    const actor = getActorFromContext(c);

    // Last run per job (best-effort: a failure here must not break the listing).
    let lastRunByJob = new Map<string, { status: CronRunStatus; finishedAt: Date }>();
    const summary = await cronRunService().getSummary({ actor });
    if (summary.data) {
        lastRunByJob = new Map(
            summary.data.lastRuns.map((run) => [
                run.jobName,
                { status: run.status, finishedAt: run.finishedAt }
            ])
        );
    }

    const jobList = cronJobs.map((job) => {
        const meta = cronMetaByName.get(job.name);
        const lastRun = lastRunByJob.get(job.name);
        const category: CronCategory = meta?.category ?? 'system';
        return {
            name: job.name,
            displayName: meta?.displayName ?? job.name,
            category,
            description: job.description,
            schedule: job.schedule,
            scheduleHuman: humanizeSchedule(job.schedule),
            enabled: job.enabled,
            nextRunAt: computeNextRun(job.schedule, job.enabled),
            lastRun: lastRun ?? null
        };
    });

    return {
        jobs: jobList,
        totalJobs: jobList.length,
        enabledJobs: jobList.filter((job) => job.enabled).length
    };
};

/**
 * Handler for triggering a cron job by name.
 * Extracted for testing purposes.
 *
 * @param c - Hono context, read to tell an ops-token run from an admin's
 * @param params - Route params containing jobName
 * @param _body - Request body (unused)
 * @param query - Query params containing optional dryRun flag
 * @returns Execution result with timing and outcome details
 */
export const triggerCronJobHandler = async (
    c: Context<AppBindings>,
    params: Record<string, unknown>,
    _body: Record<string, unknown>,
    query?: Record<string, unknown>
): Promise<
    z.infer<typeof cronJobExecutionDataSchema> | z.infer<typeof cronJobAcceptedDataSchema>
> => {
    const jobName = params.jobName as string;
    const dryRun = query?.dryRun === true;
    const newCycle = query?.newCycle === true;
    const job = getCronJob(jobName);
    if (!job) {
        throw Object.assign(new Error(`Cron job not found: ${jobName}`), {
            statusCode: 404,
            code: 'NOT_FOUND'
        });
    }
    if (!job.enabled) {
        throw Object.assign(new Error(`Cron job is disabled: ${jobName}`), {
            statusCode: 400,
            code: 'JOB_DISABLED'
        });
    }
    if (newCycle && !job.acceptsNewCycle) {
        throw Object.assign(new Error(`Cron job does not accept newCycle: ${jobName}`), {
            statusCode: 400,
            code: 'VALIDATION_ERROR'
        });
    }

    const decision = await runCronJob({
        job,
        executionMode: 'manual',
        dryRun,
        newCycle,
        ...(c.get('opsToken') === true ? { triggeredBy: OPS_TOKEN_TRIGGER } : {})
    });
    if (!decision.started) {
        throw Object.assign(new Error(`Cron job is already running: ${jobName}`), {
            statusCode: 409,
            code: 'CONFLICT',
            details: { holderRunId: decision.holderRunId }
        });
    }
    const executedAt = new Date().toISOString();
    if (job.exclusive) {
        void decision.completion.catch(() => undefined);
        return { accepted: true, runId: decision.runId, jobName, dryRun, executedAt };
    }
    const result = await decision.completion;
    return { ...result, jobName, dryRun, executedAt };
};

// ─── Route Definitions ───────────────────────────────────────────────────────

/**
 * Strict `dryRun` query parser for the manual trigger (HOS-410): the shared
 * `createBooleanQueryParamWithDefault` from `@repo/schemas`.
 *
 * Only the literal strings `'true'` and `'false'` are accepted; anything else
 * (empty, `1`, `yes`, ...) is a 400 rather than a guess, because a wrong guess
 * either runs a job the operator meant to simulate or silently simulates one
 * they meant to run. Absent keeps the historical default: a real run.
 *
 * Never use `z.coerce.boolean()` here: `Boolean('false') === true`.
 */
export const cronDryRunQuerySchema = createBooleanQueryParamWithDefault(
    'Simulate the run without making changes',
    false
);
/** Strict opt-in flag for opening a fresh reconciliation sweep cycle. */
export const cronNewCycleQuerySchema = createBooleanQueryParamWithDefault(
    'Open a fresh reconciliation sweep cycle',
    false
);

/**
 * GET /api/v1/admin/cron
 * List all registered cron jobs with their status and schedule information.
 * Requires SYSTEM_MAINTENANCE_MODE permission.
 */
const listCronJobsRoute = createAdminRoute({
    method: 'get',
    path: '/',
    summary: 'List cron jobs',
    description:
        'Returns all registered cron jobs with their schedule, enabled status, and description.',
    tags: ['Cron'],
    requiredPermissions: [PermissionEnum.SYSTEM_MAINTENANCE_MODE],
    responseSchema: cronJobsListDataSchema,
    handler: async (c) => listCronJobsHandler(c as Context<AppBindings>)
});

/**
 * POST /api/v1/admin/cron/:jobName
 * Manually trigger a registered cron job by name.
 * Supports optional dry-run mode via ?dryRun=true query param.
 * Requires SYSTEM_MAINTENANCE_MODE permission.
 */
const triggerCronJobRoute = createAdminRoute({
    method: 'post',
    path: '/{jobName}',
    summary: 'Trigger cron job',
    description:
        'Manually executes a registered cron job. Use ?dryRun=true to simulate without making changes.',
    tags: ['Cron'],
    requiredPermissions: [PermissionEnum.SYSTEM_MAINTENANCE_MODE],
    // The derived name would be `create`; this says who ran which job (HOS-3797).
    audit: { entity: 'cron', action: 'run', targetParam: 'jobName' },
    requestParams: { jobName: z.string().min(1) },
    requestQuery: { dryRun: cronDryRunQuerySchema, newCycle: cronNewCycleQuerySchema },
    responseSchema: cronJobTriggerResponseSchema,
    successStatusCode: (result) =>
        typeof result === 'object' && result !== null && 'accepted' in result ? 202 : 201,
    handler: async (c, params, body, query) =>
        triggerCronJobHandler(
            c as Context<AppBindings>,
            params,
            body,
            query as Record<string, unknown> | undefined
        )
});

// ─── Router Assembly ─────────────────────────────────────────────────────────

const app = createRouter();

// Before the routes, whose admin gate reads the actor this may set.
app.use('*', opsTokenAuth());

app.route('/', listCronJobsRoute);
// Run-history reads (SPEC-161). `/runs/summary` is registered before `/runs/{id}`
// so the literal segment is not captured as an id param.
app.route('/', listCronRunsRoute);
app.route('/', cronRunSummaryRoute);
app.route('/', getCronRunByIdRoute);
app.route('/', triggerCronJobRoute);

export { app as adminCronRoutes };
