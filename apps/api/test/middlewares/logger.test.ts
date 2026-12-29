import { Hono } from 'hono';
/**
 * Logger Middleware Tests
 * Tests the logging functionality for API requests and responses
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loggerMiddleware } from '../../src/middlewares/logger';

// Mock the logger with proper structure
vi.mock('../../src/utils/logger', () => ({
    apiLogger: {
        debug: vi.fn(),
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        permission: vi.fn()
    }
}));

// Mock environment via a mutable object so individual tests can flip
// API_ENABLE_REQUEST_LOGGING without re-mocking the module.
const { mockEnv } = vi.hoisted(() => ({
    mockEnv: {
        API_LOG_LEVEL: 'info' as string,
        API_ENABLE_REQUEST_LOGGING: true as boolean
    }
}));
vi.mock('../../src/utils/env', () => ({
    env: mockEnv,
    validateApiEnv: vi.fn()
}));

describe('Logger Middleware', () => {
    let app: Hono;

    beforeEach(() => {
        app = new Hono();
        app.use(loggerMiddleware);
        app.get('/test', (c) => c.json({ message: 'success' }));
        app.get('/error', (c) => c.json({ error: 'test error' }, 400));
        app.get('/server-error', (c) => c.json({ error: 'server error' }, 500));
        app.get('/api/v1/admin/commercial-proposals', (c) => c.json({ data: [] }));
        app.get('/api/v1/protected/billing/subscriptions', (c) =>
            c.json({ error: 'busy' }, 503, { 'Retry-After': '60' })
        );
        app.post('/api/v1/protected/billing/agreements/:id/authorize', (c) =>
            c.json({ error: 'busy' }, 503, { 'Retry-After': '60' })
        );
        app.post('/api/v1/webhooks/mercadopago', (c) =>
            c.json({ error: 'busy' }, 503, { 'Retry-After': '60' })
        );
        app.get('/maintenance', (c) =>
            c.json({ error: 'maintenance' }, 503, { 'Retry-After': '60' })
        );
        app.get('/unavailable', (c) => c.json({ error: 'down' }, 503));

        // Reset env defaults so a prior test's override does not leak.
        mockEnv.API_ENABLE_REQUEST_LOGGING = true;

        // Clear all mocks
        vi.clearAllMocks();
    });

    describe('Request Logging', () => {
        it('should log successful requests with info level', async () => {
            const res = await app.request('/test');

            expect(res.status).toBe(200);
            expect(
                vi.mocked(await import('../../src/utils/logger')).apiLogger.info
            ).toHaveBeenCalledWith(
                expect.stringContaining('GET http://localhost/test 200'),
                'SUCCESS'
            );
        });

        it('should log client errors with warn level', async () => {
            const res = await app.request('/error');

            expect(res.status).toBe(400);
            expect(
                vi.mocked(await import('../../src/utils/logger')).apiLogger.warn
            ).toHaveBeenCalledWith(
                expect.stringContaining('GET http://localhost/error 400'),
                'WARNING'
            );
        });

        it('should log server errors with error level', async () => {
            const res = await app.request('/server-error');

            expect(res.status).toBe(500);
            expect(
                vi.mocked(await import('../../src/utils/logger')).apiLogger.error
            ).toHaveBeenCalledWith(
                expect.stringContaining('GET http://localhost/server-error 500'),
                'ERROR'
            );
        });

        it('logs a 503 carrying Retry-After at warn level, never error (HOS-1968)', async () => {
            const { apiLogger } = await import('../../src/utils/logger');
            const res = await app.request('/api/v1/protected/billing/subscriptions');

            expect(res.status).toBe(503);
            expect(vi.mocked(apiLogger.warn)).toHaveBeenCalledWith(
                expect.stringContaining(
                    'GET http://localhost/api/v1/protected/billing/subscriptions 503'
                ),
                'WARNING'
            );
            expect(vi.mocked(apiLogger.error)).not.toHaveBeenCalled();
        });

        it('logs the agreement authorize deferral at warn level (HOS-3363)', async () => {
            const { apiLogger } = await import('../../src/utils/logger');
            await app.request('/api/v1/protected/billing/agreements/abc/authorize', {
                method: 'POST'
            });

            expect(vi.mocked(apiLogger.warn)).toHaveBeenCalledTimes(1);
            expect(vi.mocked(apiLogger.error)).not.toHaveBeenCalled();
        });

        it('logs the Mercado Pago webhook deferral at warn level (HOS-1976)', async () => {
            const { apiLogger } = await import('../../src/utils/logger');
            await app.request('/api/v1/webhooks/mercadopago', { method: 'POST' });

            expect(vi.mocked(apiLogger.warn)).toHaveBeenCalledTimes(1);
            expect(vi.mocked(apiLogger.error)).not.toHaveBeenCalled();
        });

        it('keeps a 503 + Retry-After from an unknown producer at error level (HOS-1976)', async () => {
            const { apiLogger } = await import('../../src/utils/logger');
            await app.request('/maintenance');

            expect(vi.mocked(apiLogger.error)).toHaveBeenCalledWith(
                expect.stringContaining('GET http://localhost/maintenance 503'),
                'ERROR'
            );
            expect(vi.mocked(apiLogger.warn)).not.toHaveBeenCalled();
        });

        it('still logs a 503 without Retry-After at error level (HOS-1968)', async () => {
            const { apiLogger } = await import('../../src/utils/logger');
            await app.request('/unavailable');

            expect(vi.mocked(apiLogger.error)).toHaveBeenCalledWith(
                expect.stringContaining('GET http://localhost/unavailable 503'),
                'ERROR'
            );
        });

        it('should include timing information in log messages', async () => {
            await app.request('/test');

            expect(
                vi.mocked(await import('../../src/utils/logger')).apiLogger.info
            ).toHaveBeenCalledWith(
                expect.stringMatching(/GET http:\/\/localhost\/test 200 \d+ms/),
                'SUCCESS'
            );
        });
    });

    describe('Different HTTP Methods', () => {
        it('should log POST requests correctly', async () => {
            app.post('/test', (c) => c.json({ message: 'posted' }));

            await app.request('/test', { method: 'POST' });

            expect(
                vi.mocked(await import('../../src/utils/logger')).apiLogger.info
            ).toHaveBeenCalledWith(
                expect.stringContaining('POST http://localhost/test 200'),
                'SUCCESS'
            );
        });

        it('should log PUT requests correctly', async () => {
            app.put('/test', (c) => c.json({ message: 'updated' }));

            await app.request('/test', { method: 'PUT' });

            expect(
                vi.mocked(await import('../../src/utils/logger')).apiLogger.info
            ).toHaveBeenCalledWith(
                expect.stringContaining('PUT http://localhost/test 200'),
                'SUCCESS'
            );
        });

        it('should log DELETE requests correctly', async () => {
            app.delete('/test', (c) => c.json({ message: 'deleted' }));

            await app.request('/test', { method: 'DELETE' });

            expect(
                vi.mocked(await import('../../src/utils/logger')).apiLogger.info
            ).toHaveBeenCalledWith(
                expect.stringContaining('DELETE http://localhost/test 200'),
                'SUCCESS'
            );
        });
    });

    describe('Error Handling', () => {
        it('should handle middleware errors gracefully', async () => {
            app.get('/middleware-error', () => {
                throw new Error('Middleware error');
            });

            await app.request('/middleware-error');

            expect(
                vi.mocked(await import('../../src/utils/logger')).apiLogger.error
            ).toHaveBeenCalledWith(
                expect.stringContaining('GET http://localhost/middleware-error 500'),
                'ERROR'
            );
        });

        it('should log timing even when errors occur', async () => {
            app.get('/timing-error', () => {
                throw new Error('Timing error');
            });

            await app.request('/timing-error');

            expect(
                vi.mocked(await import('../../src/utils/logger')).apiLogger.error
            ).toHaveBeenCalledWith(
                expect.stringMatching(/GET http:\/\/localhost\/timing-error 500 \d+ms/),
                'ERROR'
            );
        });
    });

    describe('Request logging gate (API_ENABLE_REQUEST_LOGGING)', () => {
        it('suppresses the routine access log when request logging is disabled', async () => {
            mockEnv.API_ENABLE_REQUEST_LOGGING = false;

            const res = await app.request('/test');

            expect(res.status).toBe(200);
            expect(
                vi.mocked(await import('../../src/utils/logger')).apiLogger.info
            ).not.toHaveBeenCalled();
        });

        it('suppresses 4xx client-warning logs when request logging is disabled', async () => {
            mockEnv.API_ENABLE_REQUEST_LOGGING = false;

            await app.request('/error');

            expect(
                vi.mocked(await import('../../src/utils/logger')).apiLogger.warn
            ).not.toHaveBeenCalled();
        });

        it('still logs 5xx server errors even when request logging is disabled', async () => {
            mockEnv.API_ENABLE_REQUEST_LOGGING = false;

            await app.request('/server-error');

            expect(
                vi.mocked(await import('../../src/utils/logger')).apiLogger.error
            ).toHaveBeenCalledWith(
                expect.stringContaining('GET http://localhost/server-error 500'),
                'ERROR'
            );
        });
    });

    describe('Health-probe exemption (bare root path)', () => {
        it('does not log a successful request to the bare root path', async () => {
            app.get('/', (c) => c.json({ ok: true }));

            const res = await app.request('/');

            expect(res.status).toBe(200);
            expect(
                vi.mocked(await import('../../src/utils/logger')).apiLogger.info
            ).not.toHaveBeenCalled();
        });

        it('still logs a 5xx on the bare root path', async () => {
            app.get('/', (c) => c.json({ error: 'boom' }, 500));

            await app.request('/');

            expect(
                vi.mocked(await import('../../src/utils/logger')).apiLogger.error
            ).toHaveBeenCalledWith(expect.stringContaining('GET http://localhost/ 500'), 'ERROR');
        });
    });

    describe('URL Logging', () => {
        it('should log full URLs including query parameters', async () => {
            await app.request('/test?param=value&other=123');

            expect(
                vi.mocked(await import('../../src/utils/logger')).apiLogger.info
            ).toHaveBeenCalledWith(
                expect.stringContaining('GET http://localhost/test?param=value&other=123 200'),
                'SUCCESS'
            );
        });

        it('redacts q on the commercial proposals route and preserves other params', async () => {
            const { apiLogger } = await import('../../src/utils/logger');

            await app.request(
                '/api/v1/admin/commercial-proposals?status=ISSUED&q=ana%40hotel.com&page=2'
            );

            expect(vi.mocked(apiLogger.info)).toHaveBeenCalledWith(
                expect.stringContaining(
                    'GET http://localhost/api/v1/admin/commercial-proposals?status=ISSUED&q=[redacted]&page=2 200'
                ),
                'SUCCESS'
            );
            expect(vi.mocked(apiLogger.info)).not.toHaveBeenCalledWith(
                expect.stringContaining('ana%40hotel.com'),
                expect.anything()
            );
        });

        it('should log URLs with path parameters', async () => {
            app.get('/users/:id', (c) => c.json({ id: c.req.param('id') }));

            await app.request('/users/123');

            expect(
                vi.mocked(await import('../../src/utils/logger')).apiLogger.info
            ).toHaveBeenCalledWith(
                expect.stringContaining('GET http://localhost/users/123 200'),
                'SUCCESS'
            );
        });
    });
});
