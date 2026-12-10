/**
 * Tests for DELETE /api/v1/admin/exchange-rates/:id (remove manual override)
 *
 * Verifies auth enforcement (401), permission checks (403), id validation (400),
 * the service hand-off and the service-error mapping (404 not found, 400 for a rate
 * that is not a manual override). The service is stubbed on the prototype, so no
 * database is needed.
 */
import { ExchangeRateService } from '@repo/service-core';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app.js';
import type { AppOpenAPI } from '../../../src/types.js';
import {
    actorHeaders,
    installMethod,
    RATE_ID,
    restoreInstalledMethods,
    serviceError,
    UA_HEADERS
} from './exchange-rate-route-fixtures.js';

// Test-environment alignment: `handleRouteError` imports `ServiceError` from
// `@repo/service-core/types` while the route imports it from `@repo/service-core`, and
// the global mock in `test/setup.ts` makes those two different classes, so a refusal
// thrown inside the handler fails `instanceof` and maps to 500. Same alignment as
// `test/routes/ai/chat-route.test.ts`.
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    ServiceError: (await import('@repo/service-core/types')).ServiceError
}));

describe('DELETE /api/v1/admin/exchange-rates/:id', () => {
    let app: AppOpenAPI;
    const baseUrl = '/api/v1/admin/exchange-rates';
    const nonExistentId = 'ffffffff-ffff-4fff-8fff-ffffffffffff';

    const deleteHeaders = actorHeaders({
        role: 'ADMIN',
        permissions: ['access.apiAdmin', 'exchange_rate.delete']
    });

    const insufficientHeaders = actorHeaders({
        role: 'ADMIN',
        permissions: ['access.apiAdmin', 'exchange_rate.view']
    });

    const del = (id: string, headers: Record<string, string>) =>
        app.request(`${baseUrl}/${id}`, { method: 'DELETE', headers });

    const stubRemove = () =>
        installMethod({ proto: ExchangeRateService.prototype, name: 'removeManualOverride' });

    beforeAll(async () => {
        app = initApp();
    });

    afterEach(() => {
        vi.restoreAllMocks();
        restoreInstalledMethods();
    });

    describe('Success cases', () => {
        it('deletes a manual override with a valid id and answers 204 with no body', async () => {
            const remove = stubRemove().mockResolvedValue({ data: undefined });

            const res = await del(RATE_ID, deleteHeaders);

            expect(res.status).toBe(204);
            expect(await res.text()).toBe('');
            expect(remove).toHaveBeenCalledWith(expect.anything(), { id: RATE_ID });
        });

        it.each([
            'ffffffff-ffff-4fff-8fff-ffffffffffff',
            '00000001-0000-4000-8000-000000000001',
            '12345678-1234-4567-a901-123456789012'
        ])('accepts the edge-case uuid %s', async (id) => {
            const remove = stubRemove().mockResolvedValue({ data: undefined });

            const res = await del(id, deleteHeaders);

            expect(res.status).toBe(204);
            expect(remove).toHaveBeenCalledWith(expect.anything(), { id });
        });
    });

    describe('Validation errors (400)', () => {
        it.each([
            'invalid-uuid',
            '123',
            'not-a-uuid',
            '12345678-1234-1234-1234-123456789012',
            'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx',
            'g2345678-1234-4567-8901-123456789012'
        ])('returns 400 VALIDATION_ERROR for the malformed id %s', async (id) => {
            const remove = stubRemove();

            const res = await del(id, deleteHeaders);

            expect(res.status).toBe(400);
            const body = await res.json();
            expect(body.success).toBe(false);
            expect(body.error.code).toBe('VALIDATION_ERROR');
            expect(remove).not.toHaveBeenCalled();
        });

        it('returns 400 VALIDATION_ERROR when the rate is not a manual override', async () => {
            stubRemove().mockResolvedValue(serviceError('VALIDATION_ERROR'));

            const res = await del(RATE_ID, deleteHeaders);

            expect(res.status).toBe(400);
            const body = await res.json();
            expect(body.success).toBe(false);
            expect(body.error.code).toBe('VALIDATION_ERROR');
        });
    });

    describe('Resource not found (404)', () => {
        it('returns 404 NOT_FOUND for a non-existent exchange rate', async () => {
            stubRemove().mockResolvedValue(serviceError('NOT_FOUND'));

            const res = await del(nonExistentId, deleteHeaders);

            expect(res.status).toBe(404);
            const body = await res.json();
            expect(body.success).toBe(false);
            expect(body.error.code).toBe('NOT_FOUND');
        });
    });

    describe('Authorization (401/403)', () => {
        it('returns 401 UNAUTHORIZED without authentication', async () => {
            const remove = stubRemove();

            const res = await del(RATE_ID, UA_HEADERS);

            expect(res.status).toBe(401);
            const body = await res.json();
            expect(body.success).toBe(false);
            expect(body.error.code).toBe('UNAUTHORIZED');
            expect(remove).not.toHaveBeenCalled();
        });

        it('returns 403 FORBIDDEN without EXCHANGE_RATE_DELETE', async () => {
            const remove = stubRemove();

            const res = await del(RATE_ID, insufficientHeaders);

            expect(res.status).toBe(403);
            const body = await res.json();
            expect(body.success).toBe(false);
            expect(body.error.code).toBe('FORBIDDEN');
            expect(remove).not.toHaveBeenCalled();
        });
    });

    describe('Idempotency', () => {
        it('answers 404 to the second deletion of the same id', async () => {
            stubRemove()
                .mockResolvedValueOnce({ data: undefined })
                .mockResolvedValueOnce(serviceError('NOT_FOUND'));

            const first = await del(RATE_ID, deleteHeaders);
            const second = await del(RATE_ID, deleteHeaders);

            expect(first.status).toBe(204);
            expect(second.status).toBe(404);
        });
    });
});
