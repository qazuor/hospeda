/**
 * Tests for PUT /api/v1/admin/exchange-rates/config (update configuration)
 *
 * Verifies auth enforcement (401), permission checks (403), body validation (400),
 * the service hand-off (actor and partial data) and the service-error mapping. The
 * config service is spied on the prototype, so no database is needed.
 */
import { ExchangeRateTypeEnum } from '@repo/schemas';
import { ExchangeRateConfigService } from '@repo/service-core';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app.js';
import type { AppOpenAPI } from '../../../src/types.js';
import {
    ACTOR_ID,
    actorHeaders,
    JSON_HEADERS,
    makeConfig,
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

describe('PUT /api/v1/admin/exchange-rates/config (update configuration)', () => {
    let app: AppOpenAPI;
    const base = '/api/v1/admin/exchange-rates/config';

    const updateHeaders = actorHeaders({
        role: 'ADMIN',
        permissions: ['access.apiAdmin', 'exchange_rate.config.update'],
        json: true
    });

    const insufficientHeaders = actorHeaders({
        role: 'ADMIN',
        permissions: ['access.apiAdmin', 'exchange_rate.view'],
        json: true
    });

    const put = (headers: Record<string, string>, body: unknown) =>
        app.request(base, { method: 'PUT', headers, body: JSON.stringify(body) });

    /** Stubs `updateConfig` to echo the submitted fields over the default config. */
    const stubUpdate = () =>
        vi.spyOn(ExchangeRateConfigService.prototype, 'updateConfig').mockImplementation((async ({
            data
        }: {
            data: Record<string, unknown>;
        }) => ({
            data: makeConfig({ ...data, updatedById: ACTOR_ID })
        })) as never);

    beforeAll(async () => {
        app = initApp();
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('updates the exchange rate configuration (happy path)', async () => {
        const update = stubUpdate();
        const payload = {
            defaultRateType: 'blue',
            dolarApiFetchIntervalMinutes: 30,
            exchangeRateApiFetchIntervalHours: 12,
            showConversionDisclaimer: true,
            disclaimerText: 'Las tasas son aproximadas y pueden variar.',
            enableAutoFetch: true
        };

        const res = await put(updateHeaders, payload);

        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.data).toMatchObject(payload);
        expect(body.data).toHaveProperty('id');
        expect(body.data).toHaveProperty('updatedAt');
        expect(update).toHaveBeenCalledWith({
            actor: expect.objectContaining({ id: ACTOR_ID }),
            data: payload
        });
    });

    it.each([
        [
            'defaultRateType and enableAutoFetch',
            { defaultRateType: 'oficial', enableAutoFetch: false }
        ],
        ['dolarApiFetchIntervalMinutes only', { dolarApiFetchIntervalMinutes: 15 }],
        ['exchangeRateApiFetchIntervalHours only', { exchangeRateApiFetchIntervalHours: 6 }],
        ['the disclaimer settings', { showConversionDisclaimer: false, disclaimerText: null }]
    ])('supports a partial update of %s', async (_name, payload) => {
        const update = stubUpdate();

        const res = await put(updateHeaders, payload);

        expect(res.status).toBe(200);
        expect((await res.json()).data).toMatchObject(payload);
        expect(update).toHaveBeenCalledWith(expect.objectContaining({ data: payload }));
    });

    it('accepts an empty body (no updates)', async () => {
        const update = stubUpdate();

        const res = await put(updateHeaders, {});

        expect(res.status).toBe(200);
        expect(update).toHaveBeenCalledWith(expect.objectContaining({ data: {} }));
    });

    it.each(Object.values(ExchangeRateTypeEnum))('accepts the rate type %s', async (rateType) => {
        stubUpdate();

        const res = await put(updateHeaders, { defaultRateType: rateType });

        expect(res.status).toBe(200);
        expect((await res.json()).data.defaultRateType).toBe(rateType);
    });

    it('passes the acting user to the service so it can stamp updatedById', async () => {
        const update = stubUpdate();

        const res = await put(updateHeaders, { enableAutoFetch: true });

        expect(res.status).toBe(200);
        expect((await res.json()).data.updatedById).toBe(ACTOR_ID);
        expect(update.mock.calls[0]?.[0]).toMatchObject({ actor: { id: ACTOR_ID } });
    });

    it.each([
        ['an invalid defaultRateType', { defaultRateType: 'INVALID_TYPE' }],
        ['a rate type outside the enum (cripto)', { defaultRateType: 'cripto' }],
        ['a rate type outside the enum (mayorista)', { defaultRateType: 'mayorista' }],
        ['a negative dolarApiFetchIntervalMinutes', { dolarApiFetchIntervalMinutes: -5 }],
        ['a negative exchangeRateApiFetchIntervalHours', { exchangeRateApiFetchIntervalHours: -1 }],
        ['a non-boolean enableAutoFetch', { enableAutoFetch: 'not-a-boolean' }]
    ])('returns 400 VALIDATION_ERROR for %s', async (_name, payload) => {
        const update = stubUpdate();

        const res = await put(updateHeaders, payload);

        expect(res.status).toBe(400);
        expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
        expect(update).not.toHaveBeenCalled();
    });

    it('returns 401 UNAUTHORIZED when no authentication is provided', async () => {
        const update = stubUpdate();

        const res = await put(JSON_HEADERS, { defaultRateType: 'blue' });

        expect(res.status).toBe(401);
        expect((await res.json()).error.code).toBe('UNAUTHORIZED');
        expect(update).not.toHaveBeenCalled();
    });

    it('returns 403 FORBIDDEN when the actor lacks EXCHANGE_RATE_CONFIG_UPDATE', async () => {
        const update = stubUpdate();

        const res = await put(insufficientHeaders, { defaultRateType: 'blue' });

        expect(res.status).toBe(403);
        expect((await res.json()).error.code).toBe('FORBIDDEN');
        expect(update).not.toHaveBeenCalled();
    });

    it('maps a service FORBIDDEN refusal to 403', async () => {
        vi.spyOn(ExchangeRateConfigService.prototype, 'updateConfig').mockResolvedValue(
            serviceError('FORBIDDEN') as never
        );

        const res = await put(updateHeaders, { defaultRateType: 'blue' });

        expect(res.status).toBe(403);
        expect((await res.json()).error.code).toBe('FORBIDDEN');
    });
});
