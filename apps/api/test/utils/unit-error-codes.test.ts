/**
 * The 31 multi-unit error codes (HOS-55) reach the client with their exact
 * status, code, `reason` and public-details presence, with debug mode OFF.
 *
 * None of these codes is thrown by a service yet: this sheet only registers
 * them in the enum and the two formatters. The table below pins the contract
 * each later work-unit relies on, so a code mapped in only one of the three
 * mapping sites (or dropped from the public-details allowlist) fails here.
 */

import { ServiceErrorCode } from '@repo/schemas';
import type { Context } from 'hono';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../src/utils/logger', () => ({
    apiLogger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() }
}));

vi.mock('../../src/utils/env', () => ({
    env: { NODE_ENV: 'test', HOSPEDA_API_DEBUG_ERRORS: false },
    validateApiEnv: vi.fn(),
    // `createErrorHandler` reads the response format config; mirror the real
    // defaults from `env-config-helpers.ts` instead of importing the live env.
    getResponseConfig: () => ({
        formatEnabled: true,
        includeTimestamp: true,
        apiVersion: '1.0.0',
        includeVersion: true,
        includeRequestId: true,
        includeMetadata: true,
        successMessage: 'Success',
        errorMessage: 'An error occurred'
    })
}));

// Test-environment alignment: in this vitest config `@repo/service-core/types`
// (imported by `handleRouteError`) and `@repo/service-core` (imported by the
// global handler in `middlewares/response.ts`) load two copies of
// `ServiceError`. A probe built from one fails `instanceof` in the other and
// silently collapses to 500. This mock makes the global handler throw the same
// class the route formatter checks, so ONE constructor serves both paths.
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    ServiceError: (await import('@repo/service-core/types')).ServiceError
}));

// MUST come from the `/types` subpath — the `@repo/service-core` barrel
// re-exports a separate class instance, so building the probe from it makes
// every `instanceof ServiceError` check fail and every status collapse to 500.
import { ServiceError } from '@repo/service-core/types';
import { createErrorHandler } from '../../src/middlewares/response';
import { handleRouteError } from '../../src/utils/response-helpers';

type JsonCall = { body: unknown; status: number | undefined };

const createMockContext = (): { ctx: Context; calls: JsonCall[] } => {
    const calls: JsonCall[] = [];
    const ctx = {
        req: { method: 'GET', path: '/test' },
        // `createErrorHandler`'s `addResponseHeaders` reads the existing CORS
        // headers; `handleRouteError` never touches `c.res`.
        res: { headers: { get: () => null } },
        get: (key: string) => (key === 'requestId' ? 'req-unit-1' : undefined),
        json: (body: unknown, status?: number) => {
            calls.push({ body, status });
            return { body, status } as unknown as Response;
        }
    } as unknown as Context;
    return { ctx, calls };
};

interface ErrorEnvelope {
    error: {
        code?: string;
        reason?: string;
        details?: unknown;
    };
}

function respond(error: unknown): JsonCall {
    const { ctx, calls } = createMockContext();
    handleRouteError(error, ctx);
    return calls[0]!;
}

/**
 * The full table from the sheet: status, whether `details` is part of the
 * public contract (docs/02 §4), and every code, in declaration order.
 */
const CASES: ReadonlyArray<{
    readonly code: ServiceErrorCode;
    readonly status: 409 | 422;
    readonly publicDetails: boolean;
}> = [
    { code: ServiceErrorCode.STALE_VERSION, status: 409, publicDetails: true },
    { code: ServiceErrorCode.UNIT_NAME_TAKEN, status: 409, publicDetails: true },
    { code: ServiceErrorCode.UNITS_WOULD_BE_DISCARDED, status: 409, publicDetails: true },
    { code: ServiceErrorCode.FAMILY_INCOMPATIBLE_GROUPS, status: 409, publicDetails: true },
    { code: ServiceErrorCode.PUBLISHED_UNIT_REQUIREMENT, status: 409, publicDetails: true },
    { code: ServiceErrorCode.LISTING_NOT_PUBLISHED, status: 409, publicDetails: true },
    { code: ServiceErrorCode.UNIT_HAS_FUTURE_OCCUPANCY, status: 409, publicDetails: true },
    { code: ServiceErrorCode.UNIT_DATES_TAKEN, status: 409, publicDetails: true },
    { code: ServiceErrorCode.CALENDAR_ALREADY_CONNECTED, status: 409, publicDetails: true },
    { code: ServiceErrorCode.FAMILY_LOCKED, status: 409, publicDetails: false },
    { code: ServiceErrorCode.LAST_OPERATIVE_UNIT, status: 409, publicDetails: false },
    { code: ServiceErrorCode.CONVERSION_NOT_ACCEPTED, status: 409, publicDetails: false },
    { code: ServiceErrorCode.CONVERSION_STALE, status: 409, publicDetails: false },
    { code: ServiceErrorCode.CONVERSION_ALREADY_APPLIED, status: 409, publicDetails: false },
    { code: ServiceErrorCode.CONVERSION_PLAN_REQUIRED, status: 409, publicDetails: false },
    { code: ServiceErrorCode.UNIT_INCOMPLETE, status: 422, publicDetails: true },
    { code: ServiceErrorCode.DERIVED_FROM_UNITS, status: 422, publicDetails: true },
    { code: ServiceErrorCode.UNIT_COUNT_EXCEEDED, status: 422, publicDetails: true },
    { code: ServiceErrorCode.TYPE_NOT_ALLOWED_FOR_FAMILY, status: 422, publicDetails: true },
    { code: ServiceErrorCode.UNIT_CURRENCY_MISMATCH, status: 422, publicDetails: true },
    { code: ServiceErrorCode.KEEP_SELECTION_INVALID, status: 422, publicDetails: true },
    { code: ServiceErrorCode.CONVERSION_SOURCES_INVALID, status: 422, publicDetails: true },
    { code: ServiceErrorCode.UNIT_REQUIRED, status: 422, publicDetails: false },
    { code: ServiceErrorCode.FAMILY_HAS_NO_UNITS, status: 422, publicDetails: false },
    { code: ServiceErrorCode.FAMILY_NOT_AVAILABLE, status: 422, publicDetails: false },
    { code: ServiceErrorCode.BED_SALE_REQUIRES_HOTEL, status: 422, publicDetails: false },
    { code: ServiceErrorCode.UNIT_PHOTO_CANNOT_BE_COVER, status: 422, publicDetails: false },
    { code: ServiceErrorCode.CALENDAR_SELF_IMPORT, status: 422, publicDetails: false },
    { code: ServiceErrorCode.UNIT_GROUP_NOT_IN_LISTING, status: 422, publicDetails: false },
    { code: ServiceErrorCode.CONVERSION_ADDRESS_MISMATCH, status: 422, publicDetails: false },
    { code: ServiceErrorCode.CONVERSION_CURRENCY_MISMATCH, status: 422, publicDetails: false }
];

describe('multi-unit error codes — transport contract (debug OFF)', () => {
    it('covers exactly the 31 codes of the sheet', () => {
        expect(CASES.length).toBe(31);
    });

    it.each(CASES)('$code → $status, own code, reason and details presence', ({
        code,
        status,
        publicDetails
    }) => {
        const details = { probe: 'detail' };
        const call = respond(new ServiceError(code, 'probe message', details, 'REASON_CODE'));

        expect(call.status).toBe(status);
        const body = call.body as ErrorEnvelope;
        expect(body.error.code).toBe(code);
        expect(body.error.reason).toBe('REASON_CODE');
        if (publicDetails) {
            expect(body.error.details).toEqual(details);
        } else {
            expect(body.error.details).toBeUndefined();
        }
    });
});

describe('multi-unit error codes — global handler (onError) parity', () => {
    const handler = createErrorHandler();

    /**
     * `ERROR_CODE_TO_HTTP` (`middlewares/response.ts`) is a total
     * `Record<ServiceErrorCode, number>`, so the compiler forces a member for
     * every code but NOT the right value. The switch and `statusCodeMap` inside
     * `handleRouteError` are covered by the table above and by the mapping
     * guard; this table is the only one that runs the codes through the global
     * handler, so a wrong value there (e.g. `UNIT_REQUIRED: 500`) fails here
     * instead of silently answering 500 to every middleware-thrown code.
     *
     * Only status, code and `reason` are asserted: the global handler emits
     * `details` for every 4xx (not just the public allowlist), which is the
     * pre-existing, sheet-accepted difference documented in the contract.
     */
    it.each(CASES)('$code → $status, own code and reason through createErrorHandler', ({
        code,
        status
    }) => {
        const { ctx, calls } = createMockContext();
        handler(new ServiceError(code, 'probe message', { probe: 'detail' }, 'REASON_CODE'), ctx);

        expect(calls[0]?.status).toBe(status);
        const body = calls[0]?.body as ErrorEnvelope;
        expect(body.error.code).toBe(code);
        expect(body.error.reason).toBe('REASON_CODE');
    });
});

describe('multi-unit error codes — regressions', () => {
    it('PARTNER_TYPE_IN_USE keeps its public details', () => {
        const call = respond(
            new ServiceError(ServiceErrorCode.PARTNER_TYPE_IN_USE, 'in use', { count: 3 })
        );
        expect(call.status).toBe(409);
        expect((call.body as ErrorEnvelope).error.details).toEqual({ count: 3 });
    });

    it('a plain ALREADY_EXISTS keeps its details hidden', () => {
        const call = respond(
            new ServiceError(ServiceErrorCode.ALREADY_EXISTS, 'duplicate', { secret: true })
        );
        expect((call.body as ErrorEnvelope).error.details).toBeUndefined();
    });
});
