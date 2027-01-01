/**
 * API Server Entry Point
 * Starts the Hono.js server with all configured middleware and routes
 */
import { serve } from '@hono/node-server';
import { resolveConfig } from '@repo/ai-core';
import {
    initializeModerationEngine,
    registerModerationMonitoringHooks
} from '@repo/content-moderation/engine/index';
import { ContentModerationTermModel, getDb, rolePermission } from '@repo/db';
import { configureEmailAssets } from '@repo/email';
import { configureLogger, LogFormat, LogLevel, registerCaptureHook } from '@repo/logger';
import {
    getIndexNowService,
    initializeIndexNowService,
    initializeRevalidationService,
    initializeTranslationService,
    PlatformSettingsService,
    setCalendarConnectionRevocationPort,
    setCorrelationIdResolver,
    setPermissionChangeAuditEmitter,
    setUserPermissionsCacheInvalidator
} from '@repo/service-core';
import * as Sentry from '@sentry/node';
import type { Worker } from 'bullmq';
import { count } from 'drizzle-orm';
import { initApp } from './app';
import { startCronScheduler } from './cron';
import { shutdownAnalytics } from './lib/analytics-client';
import { registerAppLogDbSink } from './lib/app-log-sink';
import { registerAuditLogPersistence } from './lib/audit-log-sink';
import { createEntityResolver } from './lib/entity-resolver';
import { isEntityPubliclyVisible } from './lib/indexnow-visibility';
import { getRequestContext, getRequestCorrelationId } from './lib/request-context';
import { closeSentry, initializeSentry } from './lib/sentry';
import { getDecryptedAiProviderCredential } from './services/ai-credential-vault.service';
import { drainRedundantAddonsNotices } from './services/billing-addon/redundant-addons-notice';
import { calendarConnectionRevocationAdapter } from './services/calendar-sync/calendar-connection-revocation.adapter';
import { initializeMediaProvider } from './services/media';
import {
    closeNewsletterDispatchResources,
    getBullMQConnection,
    getNewsletterDeliveryService
} from './services/newsletter/delivery-factory';
import { createTranslationServiceAdapter } from './services/translation-service.adapter';
import {
    drainAgreementReadiness,
    subscribeAgreementReadiness
} from './utils/agreement-readiness/coverage-listener';
import { AuditEventType, auditLog } from './utils/audit-logger';
import { closeDatabase, initializeDatabase } from './utils/database';
import { subscribeEffectiveSetCoverageInvalidation } from './utils/effective-set-coverage-invalidation';
import { env, validateApiEnv } from './utils/env';
import { listRoutes } from './utils/list-routes';
import { subscribeListingFeaturedSync } from './utils/listing-featured/featured-sync-listener';
import { subscribeListingGalleryRevalidation } from './utils/listing-media/gallery-coverage-revalidation';
import { subscribeListingCoverageRecalculation } from './utils/listing-publication/coverage-listener';
import { subscribeListingPurgedAddonCancellation } from './utils/listing-publication/listing-purged-addon-listener';
import { apiLogger } from './utils/logger';
import { shutdownMercadoPagoTrafficGovernor } from './utils/mp-traffic-governor';
import { disconnectRedis } from './utils/redis';
import { subscribeRedundantAddonsNotice } from './utils/redundant-addons/coverage-listener';
import { resolveLogFormat } from './utils/resolve-log-format';
import { subscribeTrialCoverageConversion } from './utils/trial/trial-coverage-listener';
import {
    destroyUserPermissionsCache,
    invalidateUserPermissionsCache
} from './utils/user-permissions-cache';
import { createVenueGuestListNotifier } from './utils/venue-guest-list/notifier';
import { setVenueGuestListNotifier } from './utils/venue-guest-list/notifier-registry';
import { startNewsletterWorker } from './workers/newsletter-dispatch.worker';

// Validate environment variables before starting the server
validateApiEnv();

// HOS-2540: the email logo is served by the deployment's own web origin (staging
// serves it, production may not yet). Runs before the cron scheduler, the outbox
// sender and the admin previewer can render a single email; they all live in this
// one process (tsup builds a single entry).
configureEmailAssets({ siteUrl: env.HOSPEDA_SITE_URL });

// Apply the global logger LEVEL and output FORMAT at server bootstrap (both are
// process-wide settings). Previously only FORMAT was wired, so the level stayed
// at the package default `LOG` — which emits EVERYTHING including DEBUG (I3).
//
// LEVEL: map the validated API_LOG_LEVEL (default 'info') to the logger enum so
// the effective level is actually honored. DEBUG-level logs (per-request auth /
// billing / entitlement checks, service method start/end) are silenced unless
// the operator explicitly sets API_LOG_LEVEL=debug.
//
// FORMAT controls ONLY the console output. An explicit API_LOG_FORMAT always
// wins; when unset the default is env-aware — `json` in production (and staging,
// which also runs NODE_ENV=production) so the Coolify console is parseable and
// free of chalk ANSI escapes, `pretty` in development. This is deliberately
// decoupled from the app_log_entries DB sink (SPEC-184): that sink is a separate
// logger HOOK fed by the structured `buildLogEntry`, so WARN/ERROR entries are
// persisted for the admin log viewer regardless of the console format. An
// operator wanting readable prod console output can set API_LOG_FORMAT=pretty
// (optionally with API_LOG_USE_COLORS=false to drop ANSI) without affecting the
// DB logs.
const LOG_LEVEL_BY_NAME = {
    debug: LogLevel.DEBUG,
    info: LogLevel.INFO,
    warn: LogLevel.WARN,
    error: LogLevel.ERROR
} as const;
// Explicit value wins; unset falls back to json in production, pretty in dev.
const resolvedLogFormat = resolveLogFormat({
    explicit: env.API_LOG_FORMAT,
    nodeEnv: env.NODE_ENV
});
// Forward EVERY validated API_LOG_* knob into the process-wide logger config.
// Previously only LEVEL + FORMAT were wired; the display/format knobs below were
// validated in env-schema but never consumed (silently ignored config). Now
// every one takes effect (API_ENABLE_REQUEST_LOGGING is honored separately by
// loggerMiddleware). EXPAND_OBJECT_LEVELS: -1 means "expand all", so the boolean
// flag maps to expand-all vs the package default of 2 levels.
// Inject the AsyncLocalStorage-based request context (SPEC-184) into every
// STDOUT log line. This makes requestId/userId/role/sessionId/visitorId
// grep-able in `hops logs`. Note: the `app_log_entries` DB sink is NOT
// affected by this seam — it builds its own narrower context payload
// (requestId/method/path/userId only) in app-log-sink.ts and has no
// session_id/visitor_id columns, so filtering by session/visitor is a
// stdout-only capability for now (DB-sink enrichment would be a follow-up).
// `getRequestContext()` returns `undefined` outside an active request scope
// (startup, crons, background workers), so those logs stay clean with no
// context fields. `@repo/logger` never imports this app's code directly —
// this callback is the seam.
configureLogger({
    LEVEL: LOG_LEVEL_BY_NAME[env.API_LOG_LEVEL],
    FORMAT: resolvedLogFormat === 'json' ? LogFormat.JSON : LogFormat.PRETTY,
    INCLUDE_TIMESTAMPS: env.API_LOG_INCLUDE_TIMESTAMPS,
    INCLUDE_LEVEL: env.API_LOG_INCLUDE_LEVEL,
    USE_COLORS: env.API_LOG_USE_COLORS,
    SAVE: env.API_LOG_SAVE,
    EXPAND_OBJECT_LEVELS: env.API_LOG_EXPAND_OBJECTS ? -1 : 2,
    TRUNCATE_LONG_TEXT: env.API_LOG_TRUNCATE_TEXT,
    TRUNCATE_LONG_TEXT_AT: env.API_LOG_TRUNCATE_AT,
    STRINGIFY_OBJECTS: env.API_LOG_STRINGIFY,
    // Spread into a plain object: RequestContextStore is a named interface
    // (no index signature), while the logger seam expects
    // `Record<string, unknown>`. The spread is cheap (a handful of scalar
    // fields) and keeps @repo/logger decoupled from this app's store shape.
    getContext: () => {
        const ctx = getRequestContext();
        return ctx === undefined ? undefined : { ...ctx };
    }
});

// Log a small, safe env summary ONCE here, after configureLogger() so it honors
// the prod JSON format (a log inside validateApiEnv ran before this and in two
// modules, so it was duplicated and emitted in ANSI). The full validated env
// (~100 vars, partial secrets) is never logged (I3).
apiLogger.info(
    `API env validated — NODE_ENV=${env.NODE_ENV}, API_PORT=${env.API_PORT}, ` +
        `API_LOG_LEVEL=${env.API_LOG_LEVEL}, API_LOG_FORMAT=${resolvedLogFormat}`,
    'validateApiEnv'
);

// SPEC-180 BETA-50: Warn early if the explicit Sentry environment override
// is not set in a non-development context. Without it, both staging and
// production default to NODE_ENV=production and all staging events pollute
// the production Sentry bucket, making it impossible to filter by environment.
// Operators MUST set HOSPEDA_SENTRY_ENVIRONMENT=staging on the staging container.
if (env.NODE_ENV !== 'development' && !env.HOSPEDA_SENTRY_ENVIRONMENT) {
    // apiLogger is not fully configured yet (format applies below), but the
    // warn is safe — it only uses process.env reads already available here.
    apiLogger.warn(
        'HOSPEDA_SENTRY_ENVIRONMENT not set — staging events may pollute production Sentry bucket. ' +
            'Set HOSPEDA_SENTRY_ENVIRONMENT=staging on the staging container and ' +
            'HOSPEDA_SENTRY_ENVIRONMENT=production on the production container.'
    );
}

// Initialize Sentry for error tracking (if DSN is configured)
initializeSentry();

// SPEC-180 BETA-64: Wire the @repo/logger capture hook to Sentry AFTER
// Sentry.init() so that logger.error(..., { capture: true }) call sites
// forward actionable errors to Sentry without importing @sentry/node
// inside @repo/logger (keeps the package dependency-free).
registerCaptureHook((error, extra) => {
    Sentry.captureException(error, { extra });
});

// SPEC-078-GAPS T-056 / GAP-078-014:
// Eagerly initialize the Cloudinary media provider so its init warning is
// emitted exactly once at boot (not lazily on the first upload request).
initializeMediaProvider();

const port = env.API_PORT;

/**
 * Starts the API server with database initialization
 */
const startServer = async (): Promise<void> => {
    try {
        apiLogger.info('Starting API server...', `Port: ${port}, Environment: ${env.NODE_ENV}`);

        // Initialize database connection before starting the server
        await initializeDatabase();

        initializeModerationEngine({
            env: {
                provider: env.HOSPEDA_MODERATION_PROVIDER,
                openaiApiKey: env.HOSPEDA_MODERATION_OPENAI_API_KEY,
                timeoutMs: env.HOSPEDA_MODERATION_TIMEOUT_MS,
                cacheTtlSeconds: env.HOSPEDA_MODERATION_CACHE_TTL_SECONDS
            },
            termLoader: async () => {
                const rows = await new ContentModerationTermModel().findEnabledTerms();
                return rows.map((row) => ({
                    term: row.term,
                    kind: row.kind as 'word' | 'domain',
                    category:
                        row.category as import('@repo/content-moderation/types').ModerationCategory,
                    severity: row.severity
                }));
            }
        });
        registerModerationMonitoringHooks({
            onFallbackLocal: ({ error, context }) => {
                Sentry.addBreadcrumb({
                    category: 'moderation.fallback.local',
                    level: 'warning',
                    data: {
                        context,
                        error: error.message
                    }
                });
            },
            onDegraded: ({ error, context }) => {
                Sentry.captureMessage('moderation.degraded', {
                    level: 'warning',
                    tags: { module: 'content-moderation' },
                    contexts: {
                        moderation: {
                            context,
                            error: error.message
                        }
                    }
                });
            }
        });

        // Register the logger db-sink AFTER DB init so WARN/ERROR entries are
        // persisted to app_log_entries (SPEC-184). Fire-and-forget by design.
        registerAppLogDbSink();

        // Register the audit-log persister AFTER DB init so audit/security
        // events become queryable from the admin viewers (SPEC-162).
        // Fire-and-forget by design.
        registerAuditLogPersistence();

        // SPEC-103 T-073: fail-fast healthcheck against an essential table.
        // The /health endpoint does NOT touch the DB by design, so an
        // empty DB previously booted "healthy" and only surfaced as 500s
        // when the first auth-requiring request hit the actor middleware.
        // role_permission is the cleanest tripwire: it must be populated
        // by the seed (~600+ rows) for any actor resolution to succeed.
        // If the count is 0 the deploy is broken — crash-loop so the
        // supervisor surfaces the misconfiguration immediately.
        const rolePermissionCountRows = await getDb()
            .select({ value: count() })
            .from(rolePermission);
        const rolePermissionCount = rolePermissionCountRows[0]?.value ?? 0;
        if (rolePermissionCount === 0) {
            apiLogger.error(
                'STARTUP HEALTHCHECK FAILED: role_permission table is empty. ' +
                    'The DB is unseeded or pointed at the wrong host. ' +
                    'Run `pnpm db:seed` against the target DB before redeploying. ' +
                    'Refusing to start the server.'
            );
            process.exit(1);
        }
        apiLogger.info(`Startup healthcheck OK: role_permission has ${rolePermissionCount} rows`);

        // SPEC-198 (revised, opt-in semantics): fail-loud moderation healthcheck.
        // When HOSPEDA_AI_MODERATION_REQUIRED=true, this asserts that:
        //   (a) ai_settings.moderation.providerId is configured by an admin, AND
        //   (b) that provider has a resolvable vault credential.
        // Without a configured provider, moderation is opt-in disabled — the
        // engine skips all moderation passes. Setting this flag declares that
        // moderation is mandatory for this environment, so an unconfigured or
        // uncredentialed provider is treated as a hard startup failure.
        // This MUST run after initializeDatabase() since both resolveConfig()
        // and getDecryptedAiProviderCredential() access the DB.
        if (env.HOSPEDA_AI_MODERATION_REQUIRED) {
            const aiConfig = await resolveConfig();
            const moderationProviderId = aiConfig.moderation?.providerId;
            if (!moderationProviderId) {
                apiLogger.error(
                    'STARTUP HEALTHCHECK FAILED: HOSPEDA_AI_MODERATION_REQUIRED=true but ' +
                        'ai_settings.moderation.providerId is not configured. ' +
                        'An admin must set a moderation provider in AI settings. ' +
                        'Refusing to start.'
                );
                process.exit(1);
            }
            const cred = await getDecryptedAiProviderCredential({
                providerId: moderationProviderId
            });
            if (!cred.data) {
                apiLogger.error(
                    `STARTUP HEALTHCHECK FAILED: HOSPEDA_AI_MODERATION_REQUIRED=true but no resolvable credential for moderation provider '${moderationProviderId}' in the AI vault. Store a credential via the admin credentials API (and ensure HOSPEDA_AI_VAULT_MASTER_KEY is set). Refusing to start.`
                );
                process.exit(1);
            }
            apiLogger.info(
                `Startup healthcheck OK: moderation credential resolved for provider '${moderationProviderId}'`
            );
        }

        // Initialize ISR revalidation service (optional — only if secret is configured)
        if (env.HOSPEDA_REVALIDATION_SECRET) {
            // HOS-585 G-1: search-engine notification rides the same write hook
            // as the cache purge but keeps its own gates — production only, and
            // an operator toggle read at send time. Initialized FIRST so the
            // revalidation service's observer finds it, though the lookup below
            // is lazy and does not actually depend on this order.
            const settingsService = new PlatformSettingsService({ logger: apiLogger });
            const indexNow = initializeIndexNowService({
                deployEnv: env.HOSPEDA_DEPLOY_ENV,
                nodeEnv: env.NODE_ENV,
                revalidationSecret: env.HOSPEDA_REVALIDATION_SECRET,
                siteUrl: env.HOSPEDA_SITE_URL ?? 'https://hospeda.com.ar',
                isEnabled: () => settingsService.isIndexNowEnabled(),
                // AC-4: the same hook fires on an UNPUBLISH, because purging the
                // page that just disappeared is the point of a cache purge.
                // Announcing it would advertise a URL that now 404s.
                isPubliclyVisible: isEntityPubliclyVisible
            });
            apiLogger.info(`IndexNow service initialized (adapter: ${indexNow.getAdapterName()})`);

            initializeRevalidationService({
                nodeEnv: env.NODE_ENV,
                revalidationSecret: env.HOSPEDA_REVALIDATION_SECRET,
                siteUrl: env.HOSPEDA_SITE_URL ?? 'https://hospeda.com.ar',
                // HOS-369 W1-2: the deployment identity every purged cache tag
                // is namespaced by. MUST be the same value the web app carries,
                // or purges address tags nothing emitted.
                deployEnv: env.HOSPEDA_DEPLOY_ENV,
                entityResolver: createEntityResolver(),
                onEntityChange: (event) => getIndexNowService()?.scheduleNotification(event)
            });
            apiLogger.info('ISR revalidation service initialized');
        }

        // Initialize AI content translation service (SPEC-212)
        initializeTranslationService(createTranslationServiceAdapter());
        apiLogger.info('AI translation service initialized');

        // SPEC-170: wire per-user permission-override side-effects into
        // @repo/service-core. The service cannot import the API's in-memory
        // permission cache or audit logger (package may not depend on an app),
        // so the API registers them here at startup (mirrors the revalidation init).
        setUserPermissionsCacheInvalidator(invalidateUserPermissionsCache);
        setPermissionChangeAuditEmitter((payload) =>
            auditLog({ auditEvent: AuditEventType.PERMISSION_CHANGE, ...payload })
        );

        // HOS-663: same shape — deleting an accommodation must close the OAuth
        // grants behind its calendar connections, and only this layer can reach
        // the OAuth vault and the provider clients that do it.
        setCalendarConnectionRevocationPort(calendarConnectionRevocationAdapter);
        apiLogger.info('Calendar connection revocation adapter registered');

        // HOS-1499: the domain events service-core writes (the owner acts on a
        // listing, V9a) carry the correlation U2 minted at the edge. The service
        // cannot read the API's request context, so it is wired here.
        setCorrelationIdResolver(getRequestCorrelationId);

        // HOS-2274: the guest list service mails through the outbox; only this layer owns the
        // outbox model, so the notifier is installed here (the registry defaults to a no-op).
        setVenueGuestListNotifier({ notifier: createVenueGuestListNotifier() });

        const app = initApp();
        const unsubscribeCoverage = subscribeListingCoverageRecalculation();
        const unsubscribeListingFeatured = subscribeListingFeaturedSync();
        const unsubscribeRedundantAddons = subscribeRedundantAddonsNotice();
        const unsubscribeListingGalleryRevalidation = subscribeListingGalleryRevalidation();
        const unsubscribeListingPurgedAddons = subscribeListingPurgedAddonCancellation();
        const unsubscribeTrialConversion = subscribeTrialCoverageConversion();
        const unsubscribeEffectiveSetInvalidation = subscribeEffectiveSetCoverageInvalidation();
        const unsubscribeAgreementReadiness = subscribeAgreementReadiness();

        // Newsletter dispatch worker handle — populated below after serve() resolves.
        // Hoisted here so gracefulShutdown can await its drain.
        let newsletterWorker: Worker | undefined;

        // Start the server
        const server = serve(
            {
                fetch: app.fetch,
                port
            },
            (info) => {
                apiLogger.info(`🚀 Server running on port ${info.port}`);

                // List all registered routes (one INFO line per route, ~260 of
                // them) only in local development — in staging/prod this just
                // floods the boot logs with no operational value (I3).
                if (env.NODE_ENV === 'development') {
                    setTimeout(() => {
                        listRoutes(app);
                    }, 100);
                }

                // Start cron scheduler (only in non-test environments)
                if (env.NODE_ENV !== 'test') {
                    startCronScheduler().catch((error) => {
                        // SPEC-180: cron scheduler failure is actionable — alert via Sentry.
                        apiLogger.error(
                            'Failed to start cron scheduler:',
                            error instanceof Error ? error.message : String(error),
                            { capture: true }
                        );
                    });

                    // Start the embedded BullMQ newsletter dispatch worker.
                    // Requires Redis + HOSPEDA_EMAIL_API_KEY; logs a warning and
                    // skips startup otherwise so dev environments without Docker
                    // continue to boot the API normally.
                    void (async () => {
                        // In production a missing prerequisite is a hard
                        // configuration error (admin "Send campaign" will
                        // surface SERVICE_UNAVAILABLE without anyone watching
                        // the logs). Escalate to error so monitoring picks it
                        // up; demote to warn in dev/test where it's expected
                        // to boot without Redis or Brevo.
                        const skipLog =
                            env.NODE_ENV === 'production'
                                ? apiLogger.error.bind(apiLogger)
                                : apiLogger.warn.bind(apiLogger);
                        try {
                            if (!env.HOSPEDA_REDIS_URL) {
                                skipLog(
                                    'Newsletter dispatch worker not started — HOSPEDA_REDIS_URL is unset. Admin send campaign WILL fail with SERVICE_UNAVAILABLE.'
                                );
                                return;
                            }
                            if (!env.HOSPEDA_EMAIL_API_KEY) {
                                skipLog(
                                    'Newsletter dispatch worker not started — HOSPEDA_EMAIL_API_KEY is unset. Admin send campaign WILL fail with SERVICE_UNAVAILABLE.'
                                );
                                return;
                            }
                            // The factory manages a dedicated BullMQ Redis
                            // connection (separate from the shared client)
                            // so its `maxRetriesPerRequest: null` requirement
                            // does not bleed into auth-lockout / retry-service.
                            const deliveryService = getNewsletterDeliveryService();
                            const bullmqConnection = getBullMQConnection();
                            if (!deliveryService || !bullmqConnection) {
                                skipLog(
                                    'Newsletter dispatch worker not started — factory returned null (delivery service or connection unavailable).'
                                );
                                return;
                            }
                            // TYPE-WORKAROUND: pnpm resolves ioredis at two patch versions (apps/api uses 5.10.0; bullmq pulls 5.10.1). The runtime instance from getBullMQConnection is structurally compatible with BullMQ's Worker connection option; the cast walks past the duplicated-type-identity friction.
                            newsletterWorker = startNewsletterWorker({
                                redis: bullmqConnection as unknown as Parameters<
                                    typeof startNewsletterWorker
                                >[0]['redis'],
                                deliveryService,
                                logger: apiLogger,
                                concurrency: env.HOSPEDA_NEWSLETTER_WORKER_CONCURRENCY
                            });
                            apiLogger.info(
                                `Newsletter dispatch worker started (concurrency=${env.HOSPEDA_NEWSLETTER_WORKER_CONCURRENCY}).`
                            );
                        } catch (error) {
                            // SPEC-180: worker startup failure in production is actionable.
                            apiLogger.error(
                                'Failed to start newsletter dispatch worker:',
                                error instanceof Error ? error.message : String(error),
                                { capture: true }
                            );
                        }
                    })();
                }
            }
        );

        // Graceful shutdown
        const gracefulShutdown = async (signal: string) => {
            apiLogger.info(`Received ${signal}, shutting down gracefully...`);
            unsubscribeCoverage?.();
            unsubscribeListingFeatured?.();
            unsubscribeRedundantAddons?.();
            unsubscribeListingGalleryRevalidation?.();
            unsubscribeListingPurgedAddons?.();
            unsubscribeTrialConversion?.();
            unsubscribeAgreementReadiness?.();
            unsubscribeEffectiveSetInvalidation?.();

            try {
                // Let the redundant add-ons checks already running finish their outbox write.
                await drainRedundantAddonsNotices();
                await drainAgreementReadiness();

                // Drain in-flight BullMQ jobs first — must complete BEFORE Redis
                // disconnects or the worker will throw on its outstanding ops.
                if (newsletterWorker) {
                    try {
                        apiLogger.info('Closing newsletter dispatch worker...');
                        await newsletterWorker.close();
                        apiLogger.info('Newsletter dispatch worker closed.');
                    } catch (error) {
                        apiLogger.error(
                            'Error closing newsletter dispatch worker:',
                            error instanceof Error ? error.message : String(error)
                        );
                    }
                }

                // Close the BullMQ Queue (and drop cached delivery-service
                // singleton). The Queue holds its own Redis connection
                // separate from the Worker's; closing it explicitly avoids
                // an abrupt connection reset when disconnectRedis() runs.
                try {
                    await closeNewsletterDispatchResources();
                } catch (error) {
                    apiLogger.error(
                        'Error closing newsletter dispatch queue:',
                        error instanceof Error ? error.message : String(error)
                    );
                }

                // Flush Umami analytics events
                await shutdownAnalytics();

                // Flush Sentry events
                await closeSentry(2000);

                // Clear in-memory caches
                destroyUserPermissionsCache();

                // Close Redis connection
                await shutdownMercadoPagoTrafficGovernor();
                await disconnectRedis();

                // Close database connection
                await closeDatabase();

                // Close server
                server.close(() => {
                    apiLogger.info('Server closed');
                    process.exit(0);
                });
            } catch (error) {
                apiLogger.error(
                    'Error during shutdown:',
                    error instanceof Error ? error.message : String(error)
                );
                process.exit(1);
            }

            // Force close after 60 seconds. BullMQ worker.close() drains
            // in-flight jobs for up to ~30s; we add a 30s buffer so the
            // force-exit cannot race the drain and kill the process mid-batch.
            setTimeout(() => {
                apiLogger.error('Force closing server after timeout');
                process.exit(1);
            }, 60_000);
        };

        // Handle shutdown signals
        process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
        process.on('SIGINT', () => gracefulShutdown('SIGINT'));
    } catch (error) {
        apiLogger.error(
            'Failed to start server:',
            error instanceof Error ? error.message : String(error)
        );
        process.exit(1);
    }
};

// Start the server
startServer();

/**
 * Global error handlers
 *
 * These handlers log errors but DO NOT terminate the process.
 * This allows the server to continue serving requests after non-fatal errors.
 *
 * Note: In production, these errors should be monitored via observability tools
 * (e.g., Sentry, DataDog) to track and fix issues.
 */

/**
 * Handle uncaught exceptions.
 *
 * SPEC-020 US-14 required process.exit(1) here so a long-running Node process
 * with corrupted state could not silently serve bad responses; the original
 * deployment target was Fly.io VMs.
 *
 * The handler currently logs without exiting. That was acceptable on Vercel
 * serverless (each request was isolated, process.exit mid-request would cause
 * 502s), but is NOT correct for the current VPS Coolify Docker target where
 * the process is long-running. TODO: re-enable process.exit(1) once the
 * supervisor's restart policy has been validated end-to-end on the VPS so a
 * corrupted process is killed and replaced rather than left to serve traffic.
 */
process.on('uncaughtException', (error) => {
    apiLogger.error(
        `🚨 UNCAUGHT EXCEPTION - Process state may be corrupted: ${error.message}`,
        error.stack || ''
    );

    // Capture in Sentry if enabled
    void (async () => {
        try {
            const { Sentry } = await import('./lib/sentry');
            if (Sentry.isEnabled()) {
                Sentry.captureException(error);
            }
        } catch {
            // Sentry not available, error already logged
        }
    })();

    // Log but do NOT terminate - allow the server to continue
    // In production, monitor these closely via observability tools
});

// Handle unhandled promise rejections
// These are less severe than uncaught exceptions and can usually be recovered from
process.on('unhandledRejection', (reason, promise) => {
    const reasonStr = reason instanceof Error ? reason.message : String(reason);
    const stack = reason instanceof Error ? reason.stack : '';
    apiLogger.error({
        message: `⚠️ UNHANDLED REJECTION: ${reasonStr}`,
        promise: String(promise),
        stack: stack || undefined
    });

    // Capture in Sentry if enabled
    void (async () => {
        try {
            const { Sentry } = await import('./lib/sentry');
            if (Sentry.isEnabled()) {
                Sentry.captureException(reason instanceof Error ? reason : new Error(reasonStr));
            }
        } catch {
            // Sentry not available, error already logged
        }
    })();

    // Log but do NOT terminate - allow the server to continue
    // In production, monitor these via observability tools
});
