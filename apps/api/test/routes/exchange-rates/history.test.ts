/**
 * Tests for GET /api/v1/admin/exchange-rates/history
 *
 * Verifies auth enforcement (401), permission checks (403), query validation (400),
 * pagination and the filter hand-off to the service. The service is stubbed on the
 * prototype, so no database is needed.
 */
import { ExchangeRateService } from '@repo/service-core';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app.js';
import type { AppOpenAPI } from '../../../src/types.js';
import {
    actorHeaders,
    installMethod,
    makeRate,
    restoreInstalledMethods,
    UA_HEADERS
} from './exchange-rate-route-fixtures.js';

describe('GET /api/v1/admin/exchange-rates/history', () => {
    let app: AppOpenAPI;
    const base = '/api/v1/admin/exchange-rates/history';

    const viewHeaders = actorHeaders({
        role: 'ADMIN',
        permissions: ['access.apiAdmin', 'exchange_rate.view']
    });

    const insufficientHeaders = actorHeaders({
        role: 'ADMIN',
        permissions: ['access.apiAdmin', 'exchange_rate.create']
    });

    const get = (path: string, headers: Record<string, string>) =>
        app.request(path, { method: 'GET', headers });

    const stubSearch = (items: readonly Record<string, unknown>[] = [makeRate()]) =>
        installMethod({ proto: ExchangeRateService.prototype, name: 'search' }).mockResolvedValue({
            data: { items, total: items.length }
        });

    beforeAll(async () => {
        app = initApp();
    });

    afterEach(() => {
        vi.restoreAllMocks();
        restoreInstalledMethods();
    });

    it('returns 401 UNAUTHORIZED when no authentication is provided', async () => {
        const search = stubSearch();

        const res = await get(base, UA_HEADERS);

        expect(res.status).toBe(401);
        expect((await res.json()).error.code).toBe('UNAUTHORIZED');
        expect(search).not.toHaveBeenCalled();
    });

    it('returns 403 FORBIDDEN without EXCHANGE_RATE_VIEW', async () => {
        const search = stubSearch();

        const res = await get(base, insufficientHeaders);

        expect(res.status).toBe(403);
        expect((await res.json()).error.code).toBe('FORBIDDEN');
        expect(search).not.toHaveBeenCalled();
    });

    it('returns paginated history with default pagination', async () => {
        const search = stubSearch();

        const res = await get(base, viewHeaders);

        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.data.items).toHaveLength(1);
        expect(body.data.pagination).toMatchObject({ page: 1, total: 1 });
        expect(body.data.pagination).toHaveProperty('pageSize');
        expect(search).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ page: 1 })
        );
    });

    it('forwards the pagination parameters to the service', async () => {
        const search = stubSearch();

        const res = await get(`${base}?page=2&pageSize=10`, viewHeaders);

        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.data.pagination).toMatchObject({ page: 2, pageSize: 10 });
        expect(search).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ page: 2, pageSize: 10 })
        );
    });

    it('forwards the currency filters to the service', async () => {
        const search = stubSearch();

        const res = await get(`${base}?fromCurrency=USD&toCurrency=BRL`, viewHeaders);

        expect(res.status).toBe(200);
        expect(search).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ fromCurrency: 'USD', toCurrency: 'BRL' })
        );
    });

    it('forwards the rate type filter to the service', async () => {
        const search = stubSearch();

        const res = await get(`${base}?rateType=blue`, viewHeaders);

        expect(res.status).toBe(200);
        expect(search).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ rateType: 'blue' })
        );
    });

    it('forwards the source filter to the service', async () => {
        const search = stubSearch();

        const res = await get(`${base}?source=dolarapi`, viewHeaders);

        expect(res.status).toBe(200);
        expect(search).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ source: 'dolarapi' })
        );
    });

    it('maps the date range to fromDate and toDate for the service', async () => {
        const search = stubSearch();

        const res = await get(`${base}?from=2024-01-01&to=2024-12-31`, viewHeaders);

        expect(res.status).toBe(200);
        const filters = search.mock.calls[0]?.[1] as { fromDate: Date; toDate: Date };
        expect(filters.fromDate).toEqual(new Date('2024-01-01'));
        expect(filters.toDate).toEqual(new Date('2024-12-31'));
    });

    it('forwards combined filters and pagination to the service', async () => {
        const search = stubSearch();

        const res = await get(
            `${base}?fromCurrency=USD&toCurrency=ARS&rateType=blue&source=exchangerate-api&page=1&pageSize=20`,
            viewHeaders
        );

        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.data).toHaveProperty('items');
        expect(body.data).toHaveProperty('pagination');
        expect(search).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
                fromCurrency: 'USD',
                toCurrency: 'ARS',
                rateType: 'blue',
                source: 'exchangerate-api',
                page: 1,
                pageSize: 20
            })
        );
    });

    it.each([
        ['an invalid date format', 'from=invalid-date'],
        ['an invalid currency', 'fromCurrency=INVALID'],
        ['an invalid rate type (not a RateTypeEnum value)', 'rateType=SELL'],
        ['an invalid source (not a SourceEnum value)', 'source=API_LAYER']
    ])('returns 400 VALIDATION_ERROR for %s', async (_name, query) => {
        const search = stubSearch();

        const res = await get(`${base}?${query}`, viewHeaders);

        expect(res.status).toBe(400);
        expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
        expect(search).not.toHaveBeenCalled();
    });

    it('rejects a page size over the maximum with 400', async () => {
        const search = stubSearch();

        const res = await get(`${base}?pageSize=200`, viewHeaders);

        expect(res.status).toBe(400);
        expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
        expect(search).not.toHaveBeenCalled();
    });

    it('sets the security headers', async () => {
        stubSearch();

        const res = await get(base, viewHeaders);

        expect(res.status).toBe(200);
        expect(res.headers.get('x-content-type-options')).toBe('nosniff');
        expect(res.headers.get('x-frame-options')).toBe('SAMEORIGIN');
    });

    it('is not served from the response cache (admin tier)', async () => {
        const search = stubSearch();

        const first = await get(base, viewHeaders);
        const second = await get(base, viewHeaders);

        expect(first.status).toBe(200);
        expect(second.status).toBe(200);
        expect(second.headers.get('x-cache')).not.toBe('HIT');
        expect(search).toHaveBeenCalledTimes(2);
    });
});
