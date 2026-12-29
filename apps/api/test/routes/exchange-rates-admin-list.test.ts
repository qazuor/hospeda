/**
 * Tests for GET /api/v1/admin/exchange-rates (current rates list)
 *
 * The exchange-rates screen of the panel calls the CURRENT rates list (one row
 * per pair and type, in force), not the history search. Verifies auth (401),
 * permission (403), the paginated items envelope and the filter hand-off to
 * `listCurrentRates`. The service is stubbed on the prototype, so no database
 * is needed (same harness as the history test).
 */
import { ExchangeRateService } from '@repo/service-core';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../src/app.js';
import type { AppOpenAPI } from '../../src/types.js';
import {
    actorHeaders,
    installMethod,
    makeRate,
    restoreInstalledMethods,
    UA_HEADERS
} from './exchange-rates/exchange-rate-route-fixtures.js';

describe('GET /api/v1/admin/exchange-rates (current rates)', () => {
    let app: AppOpenAPI;
    const base = '/api/v1/admin/exchange-rates';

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

    /** A manual override and an automatic rate for other pairs/types. */
    const currentRates = [
        makeRate(),
        makeRate({
            id: '44444444-4444-4444-8444-444444444444',
            rateType: 'oficial',
            source: 'dolarapi',
            isManualOverride: false
        })
    ];

    const stubListCurrentRates = (items: readonly Record<string, unknown>[] = currentRates) =>
        installMethod({
            proto: ExchangeRateService.prototype,
            name: 'listCurrentRates'
        }).mockResolvedValue({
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
        const list = stubListCurrentRates();

        const res = await get(base, UA_HEADERS);

        expect(res.status).toBe(401);
        expect((await res.json()).error.code).toBe('UNAUTHORIZED');
        expect(list).not.toHaveBeenCalled();
    });

    it('returns 403 FORBIDDEN without EXCHANGE_RATE_VIEW', async () => {
        const list = stubListCurrentRates();

        const res = await get(base, insufficientHeaders);

        expect(res.status).toBe(403);
        expect((await res.json()).error.code).toBe('FORBIDDEN');
        expect(list).not.toHaveBeenCalled();
    });

    it('returns the current rates with the paginated envelope', async () => {
        const list = stubListCurrentRates();

        const res = await get(base, viewHeaders);

        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.data.items).toHaveLength(2);
        expect(body.data.items[0]).toMatchObject({ fromCurrency: 'USD', toCurrency: 'ARS' });
        expect(body.data.pagination).toMatchObject({ page: 1, total: 2 });
        expect(body.data.pagination).toHaveProperty('pageSize');
        expect(list).toHaveBeenCalledTimes(1);
        const [actor, params] = list.mock.calls[0] as [
            unknown,
            { page: number; pageSize: number; filters?: Record<string, unknown> }
        ];
        expect(actor).toBeDefined();
        expect(params.page).toBe(1);
        expect(params.pageSize).toBeGreaterThan(0);
        expect(params.filters ?? {}).toEqual({});
    });

    it('hands the query filters to listCurrentRates', async () => {
        const list = stubListCurrentRates();

        const res = await get(
            `${base}?fromCurrency=USD&toCurrency=ARS&rateType=oficial&source=manual&isManualOverride=true&page=2&pageSize=5`,
            viewHeaders
        );

        expect(res.status).toBe(200);
        expect(list).toHaveBeenCalledTimes(1);
        const [, params] = list.mock.calls[0] as [
            unknown,
            { page: number; pageSize: number; filters?: Record<string, unknown> }
        ];
        expect(params.page).toBe(2);
        expect(params.pageSize).toBe(5);
        expect(params.filters).toEqual({
            fromCurrency: 'USD',
            toCurrency: 'ARS',
            rateType: 'oficial',
            source: 'manual',
            isManualOverride: true
        });
    });

    it('rejects an invalid query value with 400', async () => {
        const list = stubListCurrentRates();

        const res = await get(`${base}?rateType=not-a-type`, viewHeaders);

        expect(res.status).toBe(400);
        expect(list).not.toHaveBeenCalled();
    });
});
