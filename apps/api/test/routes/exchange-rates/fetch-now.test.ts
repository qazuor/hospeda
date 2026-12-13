/**
 * Tests for POST /api/v1/admin/exchange-rates/fetch-now
 *
 * Verifies auth enforcement (401), permission checks (403), the response shape and the
 * partial-failure and unexpected-failure behaviour. The fetcher is spied on the
 * prototype, so no network or database is needed.
 */
import { ExchangeRateFetcher } from '@repo/service-core';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app.js';
import type { AppOpenAPI } from '../../../src/types.js';
import { actorHeaders, JSON_HEADERS } from './exchange-rate-route-fixtures.js';

describe('POST /api/v1/admin/exchange-rates/fetch-now', () => {
    let app: AppOpenAPI;
    const endpoint = '/api/v1/admin/exchange-rates/fetch-now';

    const fetchHeaders = actorHeaders({
        role: 'ADMIN',
        permissions: ['access.apiAdmin', 'exchange_rate.fetch'],
        json: true
    });

    const insufficientHeaders = actorHeaders({
        role: 'ADMIN',
        permissions: ['access.apiAdmin', 'exchange_rate.view'],
        json: true
    });

    const fetchResult = {
        stored: 7,
        errors: [] as { source: string; error: string }[],
        fromManualOverride: 1,
        fromDolarApi: 5,
        fromExchangeRateApi: 2,
        fromDbFallback: 0
    };

    const stubFetch = (result: Record<string, unknown> = fetchResult) =>
        vi.spyOn(ExchangeRateFetcher.prototype, 'fetchAndStore').mockResolvedValue(result as never);

    const post = (headers: Record<string, string>) =>
        app.request(endpoint, { method: 'POST', headers });

    beforeAll(async () => {
        app = initApp();
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    describe('Authentication & Authorization', () => {
        it('returns 401 UNAUTHORIZED when not authenticated', async () => {
            const fetchAndStore = stubFetch();

            const res = await post(JSON_HEADERS);

            expect(res.status).toBe(401);
            expect((await res.json()).error.code).toBe('UNAUTHORIZED');
            expect(fetchAndStore).not.toHaveBeenCalled();
        });

        it('returns 403 FORBIDDEN without EXCHANGE_RATE_FETCH', async () => {
            const fetchAndStore = stubFetch();

            const res = await post(insufficientHeaders);

            expect(res.status).toBe(403);
            expect((await res.json()).error.code).toBe('FORBIDDEN');
            expect(fetchAndStore).not.toHaveBeenCalled();
        });

        it('returns 201 when the actor holds EXCHANGE_RATE_FETCH', async () => {
            const fetchAndStore = stubFetch();

            const res = await post(fetchHeaders);

            expect(res.status).toBe(201);
            expect(fetchAndStore).toHaveBeenCalledTimes(1);
        });
    });

    describe('Fetch Operation', () => {
        it('returns the fetch result with the correct structure and types', async () => {
            stubFetch();

            const res = await post(fetchHeaders);

            expect(res.status).toBe(201);
            const { data } = await res.json();
            expect(data).toEqual(fetchResult);
            expect(typeof data.stored).toBe('number');
            expect(Array.isArray(data.errors)).toBe(true);
        });

        it('reports how many rates were stored from each source', async () => {
            stubFetch();

            const res = await post(fetchHeaders);

            expect(res.status).toBe(201);
            const { data } = await res.json();
            expect(data.stored).toBe(7);
            expect(data.fromDolarApi).toBe(5);
            expect(data.fromExchangeRateApi).toBe(2);
        });

        it('returns the errors array structure', async () => {
            stubFetch({
                ...fetchResult,
                errors: [{ source: 'dolarapi', error: 'timeout' }]
            });

            const res = await post(fetchHeaders);

            expect(res.status).toBe(201);
            expect((await res.json()).data.errors).toEqual([
                { source: 'dolarapi', error: 'timeout' }
            ]);
        });

        it('handles an empty request body', async () => {
            stubFetch();

            const res = await post(fetchHeaders);

            expect(res.status).toBe(201);
        });
    });

    describe('Manual Override Handling', () => {
        it('counts manual overrides separately from fetched rates', async () => {
            stubFetch({ ...fetchResult, stored: 3, fromManualOverride: 3, fromDolarApi: 0 });

            const res = await post(fetchHeaders);

            expect(res.status).toBe(201);
            const { data } = await res.json();
            expect(data.fromManualOverride).toBe(3);
            expect(data.fromDolarApi).toBe(0);
        });
    });

    describe('Error Resilience', () => {
        it('answers 201 with partial results when one source fails', async () => {
            stubFetch({
                ...fetchResult,
                stored: 5,
                fromExchangeRateApi: 0,
                errors: [{ source: 'exchangerate-api', error: 'network error' }]
            });

            const res = await post(fetchHeaders);

            expect(res.status).toBe(201);
            const { data } = await res.json();
            expect(data.stored).toBe(5);
            expect(data.errors).toHaveLength(1);
        });

        it('answers 500 INTERNAL_ERROR when the fetch itself throws', async () => {
            vi.spyOn(ExchangeRateFetcher.prototype, 'fetchAndStore').mockRejectedValue(
                new Error('network down')
            );

            const res = await post(fetchHeaders);

            expect(res.status).toBe(500);
            expect((await res.json()).error.code).toBe('INTERNAL_ERROR');
        });
    });

    describe('OpenAPI Compliance', () => {
        it('returns a JSON envelope matching FetchNowResponseSchema', async () => {
            stubFetch();

            const res = await post(fetchHeaders);

            expect(res.status).toBe(201);
            expect(res.headers.get('content-type')).toContain('application/json');
            const body = await res.json();
            expect(body).toHaveProperty('success', true);
            expect(body.data).toMatchObject({
                stored: expect.any(Number),
                errors: expect.any(Array),
                fromManualOverride: expect.any(Number),
                fromDolarApi: expect.any(Number),
                fromExchangeRateApi: expect.any(Number),
                fromDbFallback: expect.any(Number)
            });
        });
    });
});
