/**
 * Tests for POST /api/v1/admin/exchange-rates (create manual override)
 *
 * Verifies auth enforcement (401), permission checks (403), body validation (400),
 * the service hand-off and the service-error mapping. The service is stubbed on the
 * prototype, so no database is needed.
 *
 * The body must be a full `ExchangeRateCreateInput` (the service re-validates it before
 * it overwrites `source`, `isManualOverride`, `fetchedAt` and `inverseRate`).
 */
import { ExchangeRateService } from '@repo/service-core';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app.js';
import type { AppOpenAPI } from '../../../src/types.js';
import {
    actorHeaders,
    installMethod,
    JSON_HEADERS,
    makeRate,
    restoreInstalledMethods,
    serviceError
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

describe('POST /api/v1/admin/exchange-rates (create manual override)', () => {
    let app: AppOpenAPI;
    const base = '/api/v1/admin/exchange-rates';

    const createHeaders = actorHeaders({
        role: 'ADMIN',
        permissions: ['access.apiAdmin', 'exchange_rate.create'],
        json: true
    });

    const insufficientHeaders = actorHeaders({
        role: 'ADMIN',
        permissions: ['access.apiAdmin', 'exchange_rate.view'],
        json: true
    });

    const validBody = {
        fromCurrency: 'USD',
        toCurrency: 'ARS',
        rate: 1180.5,
        inverseRate: 0.000847,
        rateType: 'blue',
        source: 'manual',
        isManualOverride: true,
        fetchedAt: '2026-01-01T00:00:00.000Z'
    };

    const post = (headers: Record<string, string>, body: unknown) =>
        app.request(base, { method: 'POST', headers, body: JSON.stringify(body) });

    const stubCreate = () =>
        installMethod({ proto: ExchangeRateService.prototype, name: 'createManualOverride' });

    beforeAll(async () => {
        app = initApp();
    });

    afterEach(() => {
        vi.restoreAllMocks();
        restoreInstalledMethods();
    });

    it('creates a manual exchange rate override (happy path)', async () => {
        const create = stubCreate().mockResolvedValue({ data: makeRate() });

        const res = await post(createHeaders, validBody);

        expect(res.status).toBe(201);
        const body = await res.json();
        expect(body.data).toMatchObject({
            fromCurrency: 'USD',
            toCurrency: 'ARS',
            rate: 1180.5,
            rateType: 'blue',
            source: 'manual',
            isManualOverride: true
        });
        expect(body.data).toHaveProperty('inverseRate');
        expect(create).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ fromCurrency: 'USD', toCurrency: 'ARS', rate: 1180.5 })
        );
    });

    it('forwards the optional expiresAt field to the service', async () => {
        const expiresAt = '2026-02-01T00:00:00.000Z';
        const create = stubCreate().mockResolvedValue({ data: makeRate({ expiresAt }) });

        const res = await post(createHeaders, { ...validBody, rateType: 'oficial', expiresAt });

        expect(res.status).toBe(201);
        expect((await res.json()).data).toHaveProperty('expiresAt');
        expect(create.mock.calls[0]?.[1]).toHaveProperty('expiresAt');
    });

    it.each([
        ['missing required fields', { fromCurrency: 'USD' }],
        ['a non-positive rate', { ...validBody, rate: -100 }],
        ['an invalid currency code', { ...validBody, fromCurrency: 'INVALID' }],
        ['an invalid rate type', { ...validBody, rateType: 'INVALID_TYPE' }]
    ])('returns 400 VALIDATION_ERROR on %s', async (_name, body) => {
        const create = stubCreate();

        const res = await post(createHeaders, body);

        expect(res.status).toBe(400);
        const json = await res.json();
        expect(json.error.code).toBe('VALIDATION_ERROR');
        expect(create).not.toHaveBeenCalled();
    });

    it('returns 401 UNAUTHORIZED when no authentication is provided', async () => {
        const create = stubCreate();

        const res = await post(JSON_HEADERS, validBody);

        expect(res.status).toBe(401);
        expect((await res.json()).error.code).toBe('UNAUTHORIZED');
        expect(create).not.toHaveBeenCalled();
    });

    it('returns 403 FORBIDDEN when the actor lacks EXCHANGE_RATE_CREATE', async () => {
        const create = stubCreate();

        const res = await post(insufficientHeaders, validBody);

        expect(res.status).toBe(403);
        expect((await res.json()).error.code).toBe('FORBIDDEN');
        expect(create).not.toHaveBeenCalled();
    });

    it('maps a service FORBIDDEN refusal to 403', async () => {
        stubCreate().mockResolvedValue(serviceError('FORBIDDEN'));

        const res = await post(createHeaders, validBody);

        expect(res.status).toBe(403);
        expect((await res.json()).error.code).toBe('FORBIDDEN');
    });
});
