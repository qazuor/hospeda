/**
 * Regression tests for HOS-3214: destination hard delete, restore and protected
 * soft delete answered 500 because the handler returned `{ id }` while the
 * declared `responseSchema` was `DestinationIdSchema` (a string). The route
 * factory validates the handler output against `responseSchema`, so every
 * successful call failed with "Response schema stripping failed".
 *
 * Pattern: mock the route factories to capture each route config, invoke the
 * handler, then validate its output against the declared `responseSchema`
 * exactly as the factory does.
 *
 * @module test/routes/destination/admin/delete-restore-response-schema
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ZodTypeAny } from 'zod';

interface CapturedConfig {
    readonly path: string;
    readonly responseSchema: ZodTypeAny;
    readonly handler: (ctx: unknown, params: unknown) => Promise<unknown>;
}

const { captured, serviceMocks } = vi.hoisted(() => ({
    captured: new Map<string, unknown>(),
    serviceMocks: {
        hardDelete: vi.fn(),
        restore: vi.fn(),
        softDelete: vi.fn()
    }
}));

vi.mock('../../../../src/utils/route-factory', () => {
    const capture = (config: { path: string; method: string }) => {
        captured.set(`${config.method}:${config.path}`, config);
        return config;
    };
    return { createAdminRoute: vi.fn(capture), createProtectedRoute: vi.fn(capture) };
});

vi.mock('../../../../src/utils/actor', () => ({
    getActorFromContext: vi.fn(() => ({ id: 'actor', roles: [], permissions: [] }))
}));

vi.mock('../../../../src/services/media', () => ({ getMediaProvider: vi.fn() }));

vi.mock('../../../../src/utils/logger', () => ({
    apiLogger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() }
}));

vi.mock('@repo/service-core', () => ({
    DestinationService: vi.fn(function () {
        return serviceMocks;
    }),
    ServiceError: class ServiceError extends Error {
        constructor(
            public readonly code: string,
            message: string
        ) {
            super(message);
        }
    }
}));

await import('../../../../src/routes/destination/admin/hardDelete');
await import('../../../../src/routes/destination/admin/restore');
await import('../../../../src/routes/destination/protected/softDelete');

const DESTINATION_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

const CASES = [
    { name: 'admin hard delete', key: 'delete:/{id}/hard', service: 'hardDelete' },
    { name: 'admin restore', key: 'post:/{id}/restore', service: 'restore' },
    { name: 'protected soft delete', key: 'delete:/{id}', service: 'softDelete' }
] as const;

describe('destination delete/restore routes: response validates against responseSchema', () => {
    beforeEach(() => {
        for (const mock of Object.values(serviceMocks)) {
            mock.mockReset();
            mock.mockResolvedValue({ data: { count: 1 } });
        }
    });

    for (const { name, key, service } of CASES) {
        it(`${name} returns a payload accepted by its declared responseSchema`, async () => {
            // Arrange
            const config = captured.get(key) as CapturedConfig;

            // Act
            const output = await config.handler({}, { id: DESTINATION_ID });
            const parsed = config.responseSchema.safeParse(output);

            // Assert
            expect(serviceMocks[service]).toHaveBeenCalledTimes(1);
            expect(parsed.success).toBe(true);
            expect(output).toEqual({ success: true });
        });
    }
});
