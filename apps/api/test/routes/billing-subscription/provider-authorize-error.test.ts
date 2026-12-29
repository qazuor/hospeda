/**
 * HOS-3342: the S1 provider-error translation lives in a shared helper so the agreement
 * authorize answers exactly what S1 answers today (AC-3.19).
 *
 * @module test/routes/billing-subscription/provider-authorize-error
 */

import { PaymentProviderError } from '@repo/payments';
import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '@repo/service-core/types';
import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';
import { respondToAuthorizeProviderError } from '../../../src/routes/billing-subscription/provider-authorize-error';
import type { AppBindings } from '../../../src/types';

vi.mock('../../../src/utils/logger', () => ({
    apiLogger: {
        warn: vi.fn(),
        info: vi.fn(),
        error: vi.fn(),
        debug: vi.fn()
    }
}));

vi.mock('../../../src/utils/env', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../src/utils/env')>()),
    env: {
        NODE_ENV: 'test',
        HOSPEDA_API_DEBUG_ERRORS: false
    },
    validateApiEnv: vi.fn()
}));

import { handleRouteError } from '../../../src/utils/response-helpers';

/** Calls the helper through a minimal Hono context and returns the raw response. */
function probe(error: unknown) {
    const app = new Hono<AppBindings>();
    app.get('/', (c) => respondToAuthorizeProviderError({ error, ctx: c }) ?? c.json(null, 200));
    return app.request('/');
}

function refusal(authorizationRefusal?: 'PAYER_EMAIL_NOT_ACCEPTED' | 'PAYER_SITE_MISMATCH') {
    return new PaymentProviderError({
        code: 'REJECTED',
        capability: 'authorize',
        message: 'Mercado Pago request failed (400)',
        ...(authorizationRefusal ? { authorizationRefusal } : {})
    });
}

function transient(kind: 'RATE_LIMITED' | 'UNAVAILABLE', retryAfterSeconds?: number) {
    return new PaymentProviderError({
        code: 'UNAVAILABLE',
        capability: 'authorize',
        message: 'Mercado Pago request failed',
        transient: retryAfterSeconds === undefined ? { kind } : { kind, retryAfterSeconds }
    });
}

describe('respondToAuthorizeProviderError', () => {
    it('answers 422 PROVIDER_REJECTED with PAYER_EMAIL_NOT_ACCEPTED', async () => {
        const res = await probe(refusal('PAYER_EMAIL_NOT_ACCEPTED'));
        expect(res.status).toBe(422);
        await expect(res.json()).resolves.toMatchObject({
            error: {
                code: 'VALIDATION_ERROR',
                reason: 'PROVIDER_REJECTED',
                details: { cause: 'PAYER_EMAIL_NOT_ACCEPTED' }
            }
        });
    });

    it('answers 422 PROVIDER_REJECTED with PAYER_SITE_MISMATCH', async () => {
        const res = await probe(refusal('PAYER_SITE_MISMATCH'));
        expect(res.status).toBe(422);
        await expect(res.json()).resolves.toMatchObject({
            error: {
                code: 'VALIDATION_ERROR',
                reason: 'PROVIDER_REJECTED',
                details: { cause: 'PAYER_SITE_MISMATCH' }
            }
        });
    });

    it('answers 422 PROVIDER_REJECTED with CREATION_FAILED for an unmeasured refusal', async () => {
        const res = await probe(refusal());
        expect(res.status).toBe(422);
        await expect(res.json()).resolves.toMatchObject({
            error: {
                code: 'VALIDATION_ERROR',
                reason: 'PROVIDER_REJECTED',
                details: { cause: 'CREATION_FAILED' }
            }
        });
    });

    it('answers 503 PROVIDER_BUSY with Retry-After when known', async () => {
        const res = await probe(transient('RATE_LIMITED', 42));
        expect(res.status).toBe(503);
        expect(res.headers.get('Retry-After')).toBe('42');
        await expect(res.json()).resolves.toMatchObject({
            error: {
                code: 'PROVIDER_RATE_LIMITED',
                reason: 'PROVIDER_BUSY',
                details: { retryAfter: 42 }
            }
        });
    });

    it('answers 503 PROVIDER_UNAVAILABLE without Retry-After when unknown', async () => {
        const res = await probe(transient('UNAVAILABLE'));
        expect(res.status).toBe(503);
        expect(res.headers.get('Retry-After')).toBeNull();
        await expect(res.json()).resolves.toMatchObject({
            error: { code: 'SERVICE_UNAVAILABLE', reason: 'PROVIDER_UNAVAILABLE' }
        });
    });

    it('returns null for an unrelated error', async () => {
        const res = await probe(new Error('some other failure'));
        expect(res.status).toBe(200);
        await expect(res.json()).resolves.toBeNull();
    });

    it('does not swallow the CREATION_NOT_APPLIED ServiceError (it falls through to common handling)', async () => {
        const error = new ServiceError(
            ServiceErrorCode.PROVIDER_ERROR,
            'Created authorization differs from requested fields',
            undefined,
            'CREATION_NOT_APPLIED'
        );
        const res = await probe(error);
        expect(res.status).toBe(200);
        await expect(res.json()).resolves.toBeNull();
    });

    it('maps CREATION_NOT_APPLIED through the common handler to 502', () => {
        const calls: { body: unknown; status: number | undefined }[] = [];
        const ctx = {
            req: { method: 'GET', path: '/test' },
            get: (key: string) => (key === 'requestId' ? 'req-test-1' : undefined),
            json: (body: unknown, status?: number) => {
                calls.push({ body, status });
                return { body, status } as unknown as Response;
            }
        };
        const error = new ServiceError(
            ServiceErrorCode.PROVIDER_ERROR,
            'Created authorization differs from requested fields',
            undefined,
            'CREATION_NOT_APPLIED'
        );

        handleRouteError(error, ctx as never);

        expect(calls[0]?.status).toBe(502);
        expect(
            (calls[0]?.body as { error?: { code?: string; reason?: string } })?.error
        ).toMatchObject({
            code: 'PROVIDER_ERROR',
            reason: 'CREATION_NOT_APPLIED'
        });
    });
});

describe('transient read failures (HOS-3363)', () => {
    const read = () =>
        new PaymentProviderError({
            code: 'UNAVAILABLE',
            capability: 'read',
            message: 'Mercado Pago request failed',
            transient: { kind: 'RATE_LIMITED', retryAfterSeconds: 20 }
        });

    it('leaves S1 as it was: a read failure is not translated', () => {
        const ctx = {} as Parameters<typeof respondToAuthorizeProviderError>[0]['ctx'];
        expect(respondToAuthorizeProviderError({ error: read(), ctx })).toBeNull();
    });

    it('answers the retryable 503 when the caller asks for reads', async () => {
        const app = new Hono<AppBindings>();
        app.get(
            '/',
            (c) =>
                respondToAuthorizeProviderError({ error: read(), ctx: c, includeReads: true }) ??
                c.json(null, 200)
        );
        const response = await app.request('/');
        expect(response.status).toBe(503);
        expect(response.headers.get('Retry-After')).toBe('20');
    });
});
