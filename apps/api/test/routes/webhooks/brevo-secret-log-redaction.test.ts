/**
 * @file brevo-secret-log-redaction.test.ts
 * @description HOS-2754: a request to the Brevo webhook leaves no trace of the secret
 * in the logger output, and the webhook still validates the secret exactly as before.
 *
 * The app under test mounts the real access-log and request-context middlewares in
 * front of the real handler, at the real mount path, with `apiLogger` mocked. Every
 * argument any logger method received is serialised and searched for the secret.
 *
 * Mutation: dropping `redactSecretPaths` from `middlewares/logger.ts` or from
 * `middlewares/request-context.ts` turns the "no trace" cases red.
 */
import { readFileSync } from 'node:fs';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
    const secret = 'brevo-path-secret-never-log-me-42';
    return {
        secret,
        processBrevoWebhookEvent: vi.fn(),
        logger: {
            debug: vi.fn(),
            info: vi.fn(),
            warn: vi.fn(),
            error: vi.fn(),
            permission: vi.fn()
        },
        env: {
            HOSPEDA_BREVO_WEBHOOK_SECRET: secret,
            API_LOG_LEVEL: 'info' as string,
            API_ENABLE_REQUEST_LOGGING: true,
            API_METRICS_SLOW_AUTH_THRESHOLD_MS: 60_000,
            API_METRICS_SLOW_REQUEST_THRESHOLD_MS: 60_000
        }
    };
});

vi.mock('../../../src/utils/env', () => ({ env: mocks.env, validateApiEnv: vi.fn() }));
vi.mock('../../../src/utils/logger', () => ({ apiLogger: mocks.logger }));
vi.mock('../../../src/utils/create-app', () => ({ createRouter: () => new Hono() }));
vi.mock('../../../src/middlewares/rate-limit', () => ({
    createPerRouteRateLimitMiddleware: () => async (_c: unknown, next: () => Promise<void>) =>
        next()
}));
vi.mock('../../../src/lib/email-open-analytics', () => ({ captureEmailOpen: vi.fn() }));
vi.mock('../../../src/routes/webhooks/brevo-direct-email', () => ({
    recordDirectEmailEvent: vi.fn(async () => 'ignored')
}));
vi.mock('@repo/db', () => ({ notificationLogModel: {} }));
vi.mock('@repo/notifications', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/notifications')>()),
    recordProviderHardBounce: vi.fn()
}));
vi.mock('@repo/service-core', async (importOriginal) => {
    const original = await importOriginal<typeof import('@repo/service-core')>();
    return {
        ...original,
        NewsletterTrackingService: class {
            processBrevoWebhookEvent = mocks.processBrevoWebhookEvent;
        }
    };
});

import { getRequestContext } from '../../../src/lib/request-context';
import { loggerMiddleware } from '../../../src/middlewares/logger';
import {
    createMetricsMiddleware,
    getMetrics,
    getPrometheusMetrics,
    resetMetrics
} from '../../../src/middlewares/metrics';
import { requestContextMiddleware } from '../../../src/middlewares/request-context';
import { _resetBrevoWebhookCache, brevoWebhookRoutes } from '../../../src/routes/webhooks/brevo';
import { SECRET_PATH_ROUTE_TEMPLATES } from '../../../src/utils/redact-secret-path';

/** Where `routes/index.ts` mounts the Brevo router. Checked against the source below. */
const MOUNT_PREFIX = '/api/v1/public/webhooks';

const SECRET = mocks.secret;
const REDACTED_URL = 'http://localhost/api/v1/public/webhooks/brevo/[redacted]';

/** The path the request context carried while the handler ran. */
let contextPath: string | undefined;

const app = new Hono()
    .use(requestContextMiddleware())
    .use(createMetricsMiddleware())
    .use(loggerMiddleware)
    .use(async (_c, next) => {
        contextPath = getRequestContext()?.path;
        await next();
    })
    .route(MOUNT_PREFIX, brevoWebhookRoutes);

const post = (token: string) =>
    app.request(`http://localhost/api/v1/public/webhooks/brevo/${token}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ event: 'delivered', email: 'reader@example.com' })
    });

/** Everything every logger method was called with, as one searchable string. */
const allLoggedText = (): string =>
    Object.values(mocks.logger)
        .flatMap((fn) => fn.mock.calls)
        .map((args) => JSON.stringify(args))
        .join('\n');

describe('Brevo webhook: the secret never reaches the logs (HOS-2754)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        _resetBrevoWebhookCache();
        contextPath = undefined;
        resetMetrics();
        mocks.env.API_LOG_LEVEL = 'info';
        mocks.env.HOSPEDA_BREVO_WEBHOOK_SECRET = SECRET;
        mocks.processBrevoWebhookEvent.mockResolvedValue({
            data: { updated: false, matchedByMessageId: false, matchedBySubscriberEmail: false }
        });
    });

    it('accepts the correct secret and logs the request with the segment redacted', async () => {
        // Act
        const response = await post(SECRET);

        // Assert
        expect(response.status).toBe(200);
        expect(mocks.processBrevoWebhookEvent).toHaveBeenCalledTimes(1);
        expect(mocks.logger.info).toHaveBeenCalledWith(
            expect.stringContaining(`POST ${REDACTED_URL} 200`),
            'SUCCESS'
        );
        expect(allLoggedText()).not.toContain(SECRET);
    });

    it('keeps the secret out of the metrics the /metrics endpoint exposes', async () => {
        await post(SECRET);
        await post(`${SECRET}x`);

        const exposed = `${JSON.stringify(getMetrics())}\n${getPrometheusMetrics()}`;
        expect(exposed).toContain('/api/v1/public/webhooks/brevo/[redacted]');
        expect(exposed).not.toContain(SECRET);
    });

    it('keeps the secret out of the request context every log line carries', async () => {
        await post(SECRET);

        expect(contextPath).toBe('/api/v1/public/webhooks/brevo/[redacted]');
    });

    it('keeps the secret out of the debug "incoming request" line', async () => {
        // Arrange
        mocks.env.API_LOG_LEVEL = 'debug';

        // Act
        await post(SECRET);

        // Assert
        expect(mocks.logger.debug).toHaveBeenCalledWith(
            expect.stringContaining(`POST ${REDACTED_URL}`)
        );
        expect(allLoggedText()).not.toContain(SECRET);
    });

    it('keeps the secret out of the logs when processing an event fails', async () => {
        // Arrange
        mocks.processBrevoWebhookEvent.mockRejectedValue(new Error('boom'));
        mocks.env.API_LOG_LEVEL = 'debug';

        // Act
        await post(SECRET);

        // Assert
        expect(mocks.logger.warn).toHaveBeenCalled();
        expect(allLoggedText()).not.toContain(SECRET);
    });

    it('rejects a wrong secret with 401, as before, and does not log the attempt raw', async () => {
        // Arrange: a near miss of the real secret is just as sensitive in a log.
        const nearMiss = `${SECRET.slice(0, -1)}0`;

        // Act
        const response = await post(nearMiss);

        // Assert
        expect(response.status).toBe(401);
        expect(await response.json()).toEqual({ error: 'invalid_signature' });
        expect(mocks.processBrevoWebhookEvent).not.toHaveBeenCalled();
        expect(mocks.logger.warn).toHaveBeenCalledWith(
            expect.stringContaining(`POST ${REDACTED_URL} 401`),
            'WARNING'
        );
        expect(allLoggedText()).not.toContain(nearMiss);
    });

    it('still rejects every request with 401 when the secret is not configured', async () => {
        // Arrange
        mocks.env.HOSPEDA_BREVO_WEBHOOK_SECRET = '';

        // Act
        const response = await post(SECRET);

        // Assert
        expect(response.status).toBe(401);
        expect(mocks.processBrevoWebhookEvent).not.toHaveBeenCalled();
        expect(allLoggedText()).not.toContain(SECRET);
    });
});

describe('Brevo webhook: the redaction template matches the real route (HOS-2754)', () => {
    it('registers exactly the mount prefix plus the router path', () => {
        // Arrange: the router path comes from the router itself, the prefix from routes/index.ts.
        const routerPaths = new Hono().route('', brevoWebhookRoutes).routes.map((r) => r.path);
        const routesIndex = readFileSync(
            new URL('../../../src/routes/index.ts', import.meta.url),
            'utf8'
        );

        // Assert
        expect(routesIndex).toContain(`app.route('${MOUNT_PREFIX}', brevoWebhookRoutes)`);
        expect(routerPaths).toContain('/brevo/:token');
        expect(SECRET_PATH_ROUTE_TEMPLATES).toContain(`${MOUNT_PREFIX}/brevo/:token`);
    });
});
