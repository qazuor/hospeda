/**
 * What a person searches for is not written to the API log (HOS-4222,
 * AC-F6-4.7), whether the request works or fails.
 */

import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { log, mockEnv } = vi.hoisted(() => ({
    log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    mockEnv: { API_LOG_LEVEL: 'debug', API_ENABLE_REQUEST_LOGGING: true }
}));
vi.mock('../../src/utils/logger', () => ({ apiLogger: log }));
vi.mock('../../src/utils/env', () => ({ env: mockEnv, validateApiEnv: vi.fn() }));

import { loggerMiddleware } from '../../src/middlewares/logger';

const EMAIL = 'ana.perez@example.com';

describe('loggerMiddleware hides the searched text (HOS-4222)', () => {
    const app = new Hono();
    app.use(loggerMiddleware);
    app.get('/users/:status', (c) =>
        c.json({ ok: c.req.query('search') === EMAIL }, Number(c.req.param('status')) as 200)
    );

    beforeEach(() => {
        for (const method of Object.values(log)) method.mockClear();
    });

    it.each([
        [200, 'info'],
        [400, 'warn'],
        [500, 'error']
    ] as const)('with a %i', async (status, level) => {
        // Act
        const response = await app.request(
            `/users/${status}?page=1&search=${encodeURIComponent(EMAIL)}`
        );

        // Assert: the route got the search, the log did not.
        expect(response.status).toBe(status);
        expect(await response.json()).toEqual({ ok: true });
        const access = log[level].mock.calls.map(([line]) => String(line)).join(' | ');
        expect(access).toContain(`/users/${status}?page=1&search=[oculto] ${status}`);
        const everything = JSON.stringify(Object.values(log).flatMap((fn) => fn.mock.calls));
        expect(everything).not.toContain('ana.perez');
    });
});
