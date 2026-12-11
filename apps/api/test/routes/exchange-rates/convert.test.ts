/**
 * Tests for GET /api/v1/public/exchange-rates/convert
 *
 * Verifies the conversion result, the default/explicit rate type hand-off, the
 * disclaimer, query validation (400), the not-found (404) and missing-config (500)
 * paths, public access and response caching. The config service and the rate fetcher
 * are spied on the prototype, so no database or network is needed.
 */
import { ExchangeRateTypeEnum, PriceCurrencyEnum } from '@repo/schemas';
import { ExchangeRateConfigService, ExchangeRateFetcher } from '@repo/service-core';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app.js';
import { clearCache } from '../../../src/middlewares/cache.js';
import type { AppOpenAPI } from '../../../src/types.js';
import { makeConfig, makeRate, UA_HEADERS } from './exchange-rate-route-fixtures.js';

// Test-environment alignment: `handleRouteError` imports `ServiceError` from
// `@repo/service-core/types` while the route imports it from `@repo/service-core`, and
// the global mock in `test/setup.ts` makes those two different classes, so a refusal
// thrown inside the handler fails `instanceof` and maps to 500. Same alignment as
// `test/routes/ai/chat-route.test.ts`.
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    ServiceError: (await import('@repo/service-core/types')).ServiceError
}));

describe('GET /api/v1/public/exchange-rates/convert', () => {
    let app: AppOpenAPI;
    const base = '/api/v1/public/exchange-rates/convert';
    const pair = `from=${PriceCurrencyEnum.USD}&to=${PriceCurrencyEnum.ARS}`;

    const get = (path: string, headers: Record<string, string> = UA_HEADERS) =>
        app.request(path, { method: 'GET', headers });

    /** Stubs the config and the fetcher with a USD to ARS rate of 1000 (source `dolarapi`). */
    const stubRate = ({
        config = makeConfig(),
        rate = makeRate({ rate: 1000, rateType: 'oficial', source: 'dolarapi' })
    }: {
        readonly config?: Record<string, unknown>;
        readonly rate?: Record<string, unknown> | null;
    } = {}) => ({
        getConfig: vi
            .spyOn(ExchangeRateConfigService.prototype, 'getConfig')
            .mockResolvedValue({ data: config } as never),
        getRateWithFallback: vi
            .spyOn(ExchangeRateFetcher.prototype, 'getRateWithFallback')
            .mockResolvedValue({ rate } as never)
    });

    beforeAll(async () => {
        app = initApp();
    });

    beforeEach(() => {
        // The convert route is behind the in-memory response cache; a hit would skip the route.
        clearCache();
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    describe('Basic functionality', () => {
        it('converts the amount with the fetched rate and returns the full result', async () => {
            const { getRateWithFallback } = stubRate();

            const res = await get(`${base}?${pair}&amount=100`);

            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body.success).toBe(true);
            expect(body.data).toMatchObject({
                convertedAmount: 100000,
                rate: 1000,
                rateType: 'oficial',
                source: 'dolarapi'
            });
            expect(typeof body.data.lastUpdated).toBe('string');
            expect(getRateWithFallback).toHaveBeenCalledWith(
                expect.objectContaining({ fromCurrency: 'USD', toCurrency: 'ARS' })
            );
        });

        it('rounds a decimal conversion to two decimals', async () => {
            stubRate({ rate: makeRate({ rate: 3, rateType: 'oficial', source: 'dolarapi' }) });

            const res = await get(`${base}?${pair}&amount=123.45`);

            expect(res.status).toBe(200);
            expect((await res.json()).data.convertedAmount).toBe(370.35);
        });
    });

    describe('Optional rateType parameter', () => {
        it('uses the configured default rate type when none is given', async () => {
            const { getRateWithFallback } = stubRate({
                config: makeConfig({ defaultRateType: 'mep' })
            });

            const res = await get(`${base}?${pair}&amount=100`);

            expect(res.status).toBe(200);
            expect(getRateWithFallback).toHaveBeenCalledWith(
                expect.objectContaining({ rateType: 'mep' })
            );
        });

        it.each([
            ['blue', ExchangeRateTypeEnum.BLUE],
            ['oficial', ExchangeRateTypeEnum.OFICIAL]
        ])('forwards the specified %s rate type to the fetcher', async (_name, rateType) => {
            const { getRateWithFallback } = stubRate({
                rate: makeRate({ rate: 1000, rateType, source: 'dolarapi' })
            });

            const res = await get(`${base}?${pair}&amount=100&rateType=${rateType}`);

            expect(res.status).toBe(200);
            expect((await res.json()).data.rateType).toBe(rateType);
            expect(getRateWithFallback).toHaveBeenCalledWith(expect.objectContaining({ rateType }));
        });
    });

    describe('Disclaimer', () => {
        it('includes the default disclaimer when enabled and no text is configured', async () => {
            stubRate({
                config: makeConfig({ showConversionDisclaimer: true, disclaimerText: null })
            });

            const res = await get(`${base}?${pair}&amount=100`);

            expect(res.status).toBe(200);
            expect((await res.json()).data.disclaimer).toMatch(/aproximadas/);
        });

        it('includes the configured disclaimer text when enabled', async () => {
            stubRate({
                config: makeConfig({
                    showConversionDisclaimer: true,
                    disclaimerText: 'Custom text'
                })
            });

            const res = await get(`${base}?${pair}&amount=100`);

            expect(res.status).toBe(200);
            expect((await res.json()).data.disclaimer).toBe('Custom text');
        });

        it('omits the disclaimer when disabled', async () => {
            stubRate({ config: makeConfig({ showConversionDisclaimer: false }) });

            const res = await get(`${base}?${pair}&amount=100`);

            expect(res.status).toBe(200);
            expect((await res.json()).data).not.toHaveProperty('disclaimer');
        });
    });

    describe('Error mapping', () => {
        it('returns 404 NOT_FOUND when no rate exists for the pair', async () => {
            stubRate({ rate: null });

            const res = await get(`${base}?${pair}&amount=100`);

            expect(res.status).toBe(404);
            expect((await res.json()).error.code).toBe('NOT_FOUND');
        });

        it('returns 500 INTERNAL_ERROR when the configuration cannot be read', async () => {
            const { getRateWithFallback } = stubRate();
            vi.spyOn(ExchangeRateConfigService.prototype, 'getConfig').mockResolvedValue({
                data: undefined
            } as never);

            const res = await get(`${base}?${pair}&amount=100`);

            expect(res.status).toBe(500);
            expect((await res.json()).error.code).toBe('INTERNAL_ERROR');
            expect(getRateWithFallback).not.toHaveBeenCalled();
        });
    });

    describe('Validation errors', () => {
        it.each([
            ['missing from parameter', `to=${PriceCurrencyEnum.ARS}&amount=100`],
            ['missing to parameter', `from=${PriceCurrencyEnum.USD}&amount=100`],
            ['missing amount parameter', pair],
            ['invalid from currency', 'from=INVALID&to=ARS&amount=100'],
            ['invalid to currency', 'from=USD&to=INVALID&amount=100'],
            ['negative amount', `${pair}&amount=-100`],
            ['zero amount', `${pair}&amount=0`],
            ['invalid rateType', 'from=USD&to=ARS&amount=100&rateType=INVALID']
        ])('returns 400 VALIDATION_ERROR for %s', async (_name, query) => {
            const { getRateWithFallback } = stubRate();

            const res = await get(`${base}?${query}`);

            expect(res.status).toBe(400);
            expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
            expect(getRateWithFallback).not.toHaveBeenCalled();
        });
    });

    describe('Public access', () => {
        it('is accessible without authentication', async () => {
            stubRate();

            const res = await get(`${base}?${pair}&amount=100`);

            expect(res.status).toBe(200);
        });

        it('does not require an authorization header', async () => {
            stubRate();

            const res = await get(`${base}?${pair}&amount=100`, { ...UA_HEADERS });

            expect(res.status).toBe(200);
            expect(res.headers.get('authorization')).toBeNull();
        });
    });

    describe('Caching', () => {
        it('serves the second identical request from the cache without running the route', async () => {
            const { getRateWithFallback } = stubRate();

            const first = await get(`${base}?${pair}&amount=100`);
            const second = await get(`${base}?${pair}&amount=100`);

            expect(first.status).toBe(200);
            expect(first.headers.get('x-cache')).toBe('MISS');
            expect(second.status).toBe(200);
            expect(second.headers.get('x-cache')).toBe('HIT');
            expect(getRateWithFallback).toHaveBeenCalledTimes(1);
        });
    });

    describe('Rate limiting', () => {
        it('accepts multiple requests within the limit', async () => {
            stubRate();

            const responses = await Promise.all(
                Array.from({ length: 5 }, (_, i) => get(`${base}?${pair}&amount=${100 + i}`))
            );

            expect(responses.map((res) => res.status)).toEqual([200, 200, 200, 200, 200]);
        });
    });
});
