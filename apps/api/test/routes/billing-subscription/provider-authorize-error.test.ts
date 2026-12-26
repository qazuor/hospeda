/**
 * HOS-3342: the S1 provider-error translation lives in a shared helper so the agreement
 * authorize answers exactly what S1 answers today (AC-3.19).
 *
 * @module test/routes/billing-subscription/provider-authorize-error
 */

import { PaymentProviderError } from '@repo/payments';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { respondToAuthorizeProviderError } from '../../../src/routes/billing-subscription/provider-authorize-error';
import type { AppBindings } from '../../../src/types';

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
});
