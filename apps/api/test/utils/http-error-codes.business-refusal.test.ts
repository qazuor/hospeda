/**
 * HOS-3195: a business refusal travels as 409 under its own `error.code`, not
 * under the generic `ALREADY_EXISTS`, in BOTH error formatters.
 */
import { ServiceErrorCode } from '@repo/schemas';
// Each formatter compares against its own module instance of `ServiceError`
// (`handleRouteError` the `/types` entry, `createErrorHandler` the root one).
import { ServiceError as RootServiceError } from '@repo/service-core';
import { ServiceError } from '@repo/service-core/types';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { createErrorHandler } from '../../src/middlewares/response';
import { resolveServiceErrorOverride } from '../../src/utils/http-error-codes';
import { handleRouteError } from '../../src/utils/response-helpers';

describe('resolveServiceErrorOverride: business refusals', () => {
    it.each([
        'RESERVATIONS_DISABLED',
        'NO_AVAILABILITY',
        'PENDING_LIMIT_REACHED',
        'TOO_LATE_TO_CANCEL',
        'TOO_EARLY_TO_MARK',
        'INVALID_TRANSITION',
        'GROUP_FULL',
        'LIST_FULL',
        'LIST_CLOSED',
        'EVENT_HAS_ACTIVE_ENTRIES'
    ])('renames ALREADY_EXISTS + %s to its own code with status 409', (reason) => {
        expect(
            resolveServiceErrorOverride({ code: ServiceErrorCode.ALREADY_EXISTS, reason })
        ).toEqual({ statusCode: 409, code: reason });
    });

    it.each([
        'DUPLICATE_REQUEST',
        'ALREADY_MEMBER',
        'ALREADY_REGISTERED',
        'DUPLICATE_LOCATION',
        'SECTION_ABSENT'
    ])('keeps ALREADY_EXISTS for %s, which really is "already exists" or has its own contract', (reason) => {
        expect(
            resolveServiceErrorOverride({ code: ServiceErrorCode.ALREADY_EXISTS, reason })
        ).toBeUndefined();
    });

    it('only renames ALREADY_EXISTS, never another code carrying the same reason', () => {
        expect(
            resolveServiceErrorOverride({
                code: ServiceErrorCode.VALIDATION_ERROR,
                reason: 'RESERVATIONS_DISABLED'
            })
        ).toBeUndefined();
    });
});

describe('both formatters publish the renamed code and keep details.reason', () => {
    const refusal = (Error_: typeof ServiceError = ServiceError) =>
        new Error_(
            ServiceErrorCode.ALREADY_EXISTS,
            'reservations are disabled',
            { reason: 'RESERVATIONS_DISABLED' },
            'RESERVATIONS_DISABLED'
        );

    it('route formatter (handleRouteError)', async () => {
        const app = new Hono();
        app.get('/', (c) => handleRouteError(refusal(), c));

        const response = await app.request('/');
        const body = await response.json();

        expect(response.status).toBe(409);
        expect(body.error).toMatchObject({
            code: 'RESERVATIONS_DISABLED',
            reason: 'RESERVATIONS_DISABLED',
            details: { reason: 'RESERVATIONS_DISABLED' }
        });
    });

    it('global handler (createErrorHandler)', async () => {
        const app = new Hono();
        app.onError(createErrorHandler());
        app.get('/', () => {
            throw refusal(RootServiceError as unknown as typeof ServiceError);
        });

        const response = await app.request('/');
        const body = await response.json();

        expect(response.status).toBe(409);
        expect(body.error.code).toBe('RESERVATIONS_DISABLED');
        expect(body.error.reason).toBe('RESERVATIONS_DISABLED');
    });
});
