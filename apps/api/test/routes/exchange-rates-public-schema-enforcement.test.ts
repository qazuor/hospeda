/**
 * Regression tests for SPEC-210 PR1 — exchange-rates public list schema enforcement.
 *
 * Verifies that the `GET /api/v1/public/exchange-rates` route serializes responses
 * through `ExchangeRatePublicSchema` and NEVER leaks the internal-only fields
 * `source`, `isManualOverride`, and `expiresAt`.
 *
 * These tests run without a real database. The service is stubbed to return a full
 * entity row, and the route is exercised through the Hono app instance (`initApp()`).
 *
 * Endpoint: GET /api/v1/public/exchange-rates
 */

import { ExchangeRatePublicSchema } from '@repo/schemas';
import { ExchangeRateService } from '@repo/service-core';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../src/app.js';
import { clearCache } from '../../src/middlewares/cache.js';
import type { AppOpenAPI } from '../../src/types.js';
import {
    installMethod,
    makeRate,
    restoreInstalledMethods
} from './exchange-rates/exchange-rate-route-fixtures.js';

describe('GET /api/v1/public/exchange-rates — schema enforcement (SPEC-210)', () => {
    let app: AppOpenAPI;
    const base = '/api/v1/public/exchange-rates';
    const headers = { 'user-agent': 'vitest', accept: 'application/json' };

    /** Stubs the service so the route serializes a FULL entity row (internal fields included). */
    const stubSearchWithFullRow = () =>
        installMethod({ proto: ExchangeRateService.prototype, name: 'search' }).mockResolvedValue({
            data: { items: [makeRate({ expiresAt: '2026-02-01T00:00:00.000Z' })], total: 1 }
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

    describe('Route Registration', () => {
        it('is registered and answers 200', async () => {
            stubSearchWithFullRow();

            const res = await app.request(base, { method: 'GET', headers });

            expect(res.status).toBe(200);
        });
    });

    describe('Public Access', () => {
        it('does not require authentication (no 401/403 without credentials)', async () => {
            stubSearchWithFullRow();

            const res = await app.request(base, { method: 'GET', headers });

            expect(res.status).toBe(200);
        });
    });

    describe('Field-level leak regression (SPEC-210)', () => {
        /**
         * REGRESSION: before SPEC-210, the route used ExchangeRateSchema
         * (full entity) which includes `source`, `isManualOverride`, and
         * `expiresAt`. The fix wires ExchangeRatePublicSchema which omits them.
         */
        it('does NOT include source, isManualOverride, or expiresAt in any list item', async () => {
            stubSearchWithFullRow();

            const res = await app.request(base, { method: 'GET', headers });

            expect(res.status).toBe(200);
            const body = await res.json();
            // Standard paginated envelope: { success, data: { items: [...], pagination: {...} } }
            expect(body.data.items).toHaveLength(1);
            for (const item of body.data.items as Record<string, unknown>[]) {
                expect(item).not.toHaveProperty('source');
                expect(item).not.toHaveProperty('isManualOverride');
                expect(item).not.toHaveProperty('expiresAt');
            }
        });

        it('includes the expected public fields (id, fromCurrency, toCurrency, rate, inverseRate, rateType, fetchedAt)', async () => {
            stubSearchWithFullRow();

            const res = await app.request(base, { method: 'GET', headers });

            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body.data.items).toHaveLength(1);
            for (const item of body.data.items as Record<string, unknown>[]) {
                expect(item).toHaveProperty('id');
                expect(item).toHaveProperty('fromCurrency');
                expect(item).toHaveProperty('toCurrency');
                expect(item).toHaveProperty('rate');
                expect(item).toHaveProperty('inverseRate');
                expect(item).toHaveProperty('rateType');
                expect(item).toHaveProperty('fetchedAt');
            }
        });
    });

    describe('Schema unit tests — always run (no DB required)', () => {
        /**
         * These tests call ExchangeRatePublicSchema.safeParse() directly.
         * They ALWAYS run regardless of DB availability or HTTP response status,
         * ensuring that a schema revert would be caught even in the DB-less CI env.
         *
         * Build a raw object that includes all known internal fields and verify
         * that ExchangeRatePublicSchema strips every one of them.
         *
         * Enum values are lowercase strings as defined in the TypeScript enums:
         *   rateType: 'oficial' | 'blue' | 'mep' | 'ccl' | 'tarjeta' | 'standard'
         *   source:   'dolarapi' | 'exchangerate-api' | 'manual'
         */
        it('ExchangeRatePublicSchema.safeParse() strips source, isManualOverride, and expiresAt', () => {
            const raw = {
                // Public fields (correct enum values — lowercase)
                id: '123e4567-e89b-12d3-a456-426614174000',
                fromCurrency: 'USD',
                toCurrency: 'ARS',
                rate: 1250.5,
                inverseRate: 0.0008,
                rateType: 'oficial',
                fetchedAt: new Date(),
                // Internal-only fields that must be stripped
                source: 'dolarapi',
                isManualOverride: false,
                expiresAt: new Date(),
                // Extra audit timestamps present on the full entity
                createdAt: new Date(),
                updatedAt: new Date()
            };

            const result = ExchangeRatePublicSchema.safeParse(raw);
            expect(result.success).toBe(true);
            if (result.success) {
                const data = result.data as Record<string, unknown>;
                expect(data).not.toHaveProperty('source');
                expect(data).not.toHaveProperty('isManualOverride');
                expect(data).not.toHaveProperty('expiresAt');
                // Also assert audit timestamps are stripped
                expect(data).not.toHaveProperty('createdAt');
                expect(data).not.toHaveProperty('updatedAt');
            }
        });

        it('ExchangeRatePublicSchema.safeParse() preserves the required public fields', () => {
            const raw = {
                id: '123e4567-e89b-12d3-a456-426614174000',
                fromCurrency: 'USD',
                toCurrency: 'ARS',
                rate: 1250.5,
                inverseRate: 0.0008,
                rateType: 'oficial',
                fetchedAt: new Date(),
                // Extra internal fields — must be stripped but must not prevent parse
                source: 'manual',
                isManualOverride: true,
                expiresAt: null
            };

            const result = ExchangeRatePublicSchema.safeParse(raw);
            expect(result.success).toBe(true);
            if (result.success) {
                const data = result.data as Record<string, unknown>;
                expect(data).toHaveProperty('id');
                expect(data).toHaveProperty('fromCurrency');
                expect(data).toHaveProperty('toCurrency');
                expect(data).toHaveProperty('rate');
                expect(data).toHaveProperty('inverseRate');
                expect(data).toHaveProperty('rateType');
                expect(data).toHaveProperty('fetchedAt');
            }
        });
    });
});
