/**
 * Tests for GET /api/v1/public/exchange-rates
 *
 * Verifies the paginated response, the filter hand-off to the service, query
 * validation (400) and the service-error mapping. The service is spied on the
 * prototype, so no database is needed.
 */
import { ExchangeRateSourceEnum, ExchangeRateTypeEnum, PriceCurrencyEnum } from '@repo/schemas';
import { ExchangeRateService } from '@repo/service-core';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app.js';
import { clearCache } from '../../../src/middlewares/cache.js';
import type { AppOpenAPI } from '../../../src/types.js';
import {
    installMethod,
    makeRate,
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

describe('GET /api/v1/public/exchange-rates', () => {
    let app: AppOpenAPI;
    const base = '/api/v1/public/exchange-rates';

    const get = (path: string) => app.request(path, { method: 'GET', headers: UA_HEADERS });

    const mockSearch = (items: readonly Record<string, unknown>[] = []) =>
        installMethod({ proto: ExchangeRateService.prototype, name: 'search' }).mockResolvedValue({
            data: { items, total: items.length }
        });

    beforeAll(async () => {
        app = initApp();
    });

    beforeEach(() => {
        // The public list is behind the in-memory response cache; a hit would skip the route.
        clearCache();
    });

    afterEach(() => {
        vi.restoreAllMocks();
        restoreInstalledMethods();
    });

    describe('Basic functionality', () => {
        it('returns 200 with the paginated envelope and no filters', async () => {
            const search = mockSearch();

            const res = await get(base);

            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body.success).toBe(true);
            expect(body.data.items).toEqual([]);
            expect(body.data.pagination).toMatchObject({ page: 1, total: 0 });
            expect(search).toHaveBeenCalledWith(
                expect.anything(),
                expect.objectContaining({ page: 1 })
            );
        });

        it('returns the rates the service found', async () => {
            mockSearch([makeRate()]);

            const res = await get(base);

            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body.data.items).toHaveLength(1);
            expect(body.data.items[0].id).toBe(makeRate().id);
            expect(body.data.pagination.total).toBe(1);
        });
    });

    describe('Filtering', () => {
        it.each([
            ['fromCurrency', `fromCurrency=${PriceCurrencyEnum.USD}`, { fromCurrency: 'USD' }],
            ['toCurrency', `toCurrency=${PriceCurrencyEnum.ARS}`, { toCurrency: 'ARS' }],
            [
                'currency pair',
                `fromCurrency=${PriceCurrencyEnum.USD}&toCurrency=${PriceCurrencyEnum.ARS}`,
                { fromCurrency: 'USD', toCurrency: 'ARS' }
            ],
            ['rateType', `rateType=${ExchangeRateTypeEnum.OFICIAL}`, { rateType: 'oficial' }]
        ])('forwards the %s filter to the service', async (_name, query, expected) => {
            const search = mockSearch();

            const res = await get(`${base}?${query}`);

            expect(res.status).toBe(200);
            expect(search).toHaveBeenCalledWith(
                expect.anything(),
                expect.objectContaining(expected)
            );
        });

        it('rejects the internal-only source filter with 400 (SPEC-210 tier leak)', async () => {
            const search = mockSearch();

            const res = await get(`${base}?source=${ExchangeRateSourceEnum.DOLARAPI}`);

            expect(res.status).toBe(400);
            expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
            expect(search).not.toHaveBeenCalled();
        });

        it('forwards combined filters to the service', async () => {
            const search = mockSearch();

            const res = await get(
                `${base}?fromCurrency=USD&toCurrency=ARS&rateType=${ExchangeRateTypeEnum.BLUE}`
            );

            expect(res.status).toBe(200);
            expect(search).toHaveBeenCalledWith(
                expect.anything(),
                expect.objectContaining({
                    fromCurrency: 'USD',
                    toCurrency: 'ARS',
                    rateType: 'blue'
                })
            );
        });
    });

    describe('Response format', () => {
        it('serializes only the public fields of each rate', async () => {
            mockSearch([makeRate()]);

            const res = await get(base);

            expect(res.status).toBe(200);
            const [rate] = (await res.json()).data.items;
            for (const field of [
                'id',
                'fromCurrency',
                'toCurrency',
                'rate',
                'inverseRate',
                'rateType',
                'fetchedAt'
            ]) {
                expect(rate).toHaveProperty(field);
            }
            expect(typeof rate.rate).toBe('number');
            expect(typeof rate.inverseRate).toBe('number');
            expect(rate).not.toHaveProperty('source');
            expect(rate).not.toHaveProperty('isManualOverride');
        });
    });

    describe('Validation errors', () => {
        it.each([
            ['fromCurrency', 'fromCurrency=INVALID'],
            ['toCurrency', 'toCurrency=INVALID'],
            ['rateType', 'rateType=INVALID']
        ])('returns 400 VALIDATION_ERROR for an invalid %s', async (_name, query) => {
            const search = mockSearch();

            const res = await get(`${base}?${query}`);

            expect(res.status).toBe(400);
            expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
            expect(search).not.toHaveBeenCalled();
        });
    });

    describe('Service errors', () => {
        it('maps a service FORBIDDEN refusal to 403', async () => {
            installMethod({
                proto: ExchangeRateService.prototype,
                name: 'search'
            }).mockResolvedValue(serviceError('FORBIDDEN'));

            const res = await get(base);

            expect(res.status).toBe(403);
            expect((await res.json()).error.code).toBe('FORBIDDEN');
        });
    });
});
