/**
 * Tests for all health routes (migrated)
 * Tests the refactored health routes with new validation system
 */

import { beforeAll, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';

describe('Health Routes (Migrated)', () => {
    beforeAll(() => {
        // Initialize environment variables before running tests
        validateApiEnv();
    });

    describe('GET /health/live', () => {
        it('should return success response with correct format', async () => {
            const app = initApp();

            const res = await app.request('/health/live', {
                headers: {
                    'user-agent': 'test-agent'
                }
            });

            expect(res.status).toBe(200);
            const data = await res.json();

            expect(data.success).toBe(true);
            expect(data.data.alive).toBe(true);
            expect(data.data.timestamp).toBeDefined();
            expect(data.metadata.timestamp).toBeDefined();
            expect(data.metadata.requestId).toBeDefined();
        });
    });

    describe('GET /health/ready', () => {
        it('should return success response with correct format', async () => {
            const app = initApp();

            const res = await app.request('/health/ready', {
                headers: {
                    'user-agent': 'test-agent'
                }
            });

            expect(res.status).toBe(200);
            const data = await res.json();

            expect(data.success).toBe(true);
            expect(data.data.ready).toBe(true);
            expect(data.data.timestamp).toBeDefined();
            expect(data.metadata.timestamp).toBeDefined();
            expect(data.metadata.requestId).toBeDefined();
        });
    });

    describe('GET /health', () => {
        it('should return success response with health status', async () => {
            const app = initApp();

            const res = await app.request('/health', {
                headers: {
                    'user-agent': 'test-agent'
                }
            });

            expect(res.status).toBe(200);
            const data = await res.json();

            // `GET /health` is registered in createApp() BEFORE the middleware chain
            // (load-balancer probe): a bare `{ status, timestamp }` with no envelope.
            expect(data.status).toBe('ok');
            expect(data.timestamp).toBeDefined();
        });
    });

    describe('GET /health/db', () => {
        it('should report the database as down when it was never initialized', async () => {
            const app = initApp();

            const res = await app.request('/health/db', {
                headers: {
                    'user-agent': 'test-agent'
                }
            });

            // This file never calls `initializeDb()`, so `getDb()` throws inside the route
            // and the handler answers its "database is down" 503 (the envelope still says
            // `success: true`: it is the probe's payload, not an error response).
            expect(res.status).toBe(503);

            const data = await res.json();

            expect(data.success).toBe(true);
            expect(data.data.status).toBe('down');
            expect(data.data.database.status).toBe('disconnected');
            expect(data.data.database.responseTime).toBeDefined();
            expect(data.data.timestamp).toBeDefined();
            expect(data.data.uptime).toBeDefined();
            expect(data.data.version).toBeDefined();
            expect(data.metadata.timestamp).toBeDefined();
            expect(data.metadata.requestId).toBeDefined();

            expect(data.data.database.error).toBeDefined();
        });

        it('should include request ID in metadata', async () => {
            const app = initApp();

            const res = await app.request('/health/db', {
                headers: {
                    'user-agent': 'test-agent',
                    'x-request-id': 'test-request-456'
                }
            });

            // No `initializeDb()` in this file: the handler answers its 503 (see above).
            expect(res.status).toBe(503);

            const data = await res.json();
            expect(data.metadata.requestId).toBe('test-request-456');
        });
    });

    describe('Validation', () => {
        it('should reject requests without user-agent on the routed health endpoints', async () => {
            // The route-level `skipValidation` flag is set by a per-route middleware that
            // runs AFTER the global validation middleware, so it cannot exempt /health/live
            // and /health/ready from the user-agent requirement. Only the bare `/health`
            // probe (registered before the middleware chain) is exempt.
            const app = initApp();
            const endpoints = ['/health/live', '/health/ready', '/health/db'];

            for (const endpoint of endpoints) {
                const res = await app.request(endpoint, { headers: {} });

                expect(res.status).toBe(400);
                const data = await res.json();
                expect(data.success).toBe(false);
                expect(data.error.code).toBe('MISSING_REQUIRED_HEADER');
            }
        });

        it('should serve the bare /health probe without user-agent (registered before the middleware chain)', async () => {
            const app = initApp();

            const res = await app.request('/health', { headers: {} });

            expect(res.status).toBe(200);
        });

        it('should accept requests with valid Accept header for all health endpoints', async () => {
            const app = initApp();
            const endpoints = ['/health/live', '/health/ready', '/health', '/health/db'];

            for (const endpoint of endpoints) {
                const res = await app.request(endpoint, {
                    headers: {
                        'user-agent': 'test-agent',
                        accept: 'application/json'
                    }
                });

                // /health/db answers 503 here: no `initializeDb()` in this file.
                expect(res.status).toBe(endpoint === '/health/db' ? 503 : 200);
            }
        });

        it('should accept requests with wildcard Accept header for all health endpoints', async () => {
            const app = initApp();
            const endpoints = ['/health/live', '/health/ready', '/health', '/health/db'];

            for (const endpoint of endpoints) {
                const res = await app.request(endpoint, {
                    headers: {
                        'user-agent': 'test-agent',
                        accept: '*/*'
                    }
                });

                // /health/db answers 503 here: no `initializeDb()` in this file.
                expect(res.status).toBe(endpoint === '/health/db' ? 503 : 200);
            }
        });
    });
});
