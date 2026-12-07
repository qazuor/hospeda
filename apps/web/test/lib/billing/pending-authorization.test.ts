import { describe, expect, it } from 'vitest';
import {
    isMercadoPagoCheckoutUrl,
    type PendingAuthorizationInput,
    resolvePendingAuthorizationView
} from '@/lib/billing/pending-authorization';

const URL_OK = 'https://www.mercadopago.com.ar/subscriptions/checkout?preapproval_id=abc';

function block(overrides: Partial<PendingAuthorizationInput>): PendingAuthorizationInput {
    return {
        state: 'open',
        cancellable: true,
        checkoutUrl: URL_OK,
        windowEndsAt: '2026-12-02T12:00:00.000Z',
        ...overrides
    };
}

describe('HOS-2714: resolvePendingAuthorizationView', () => {
    it('offers the stored link when the server says the attempt is open', () => {
        // Act
        const view = resolvePendingAuthorizationView({ pendingAuthorization: block({}) });

        // Assert
        expect(view).toEqual({ kind: 'resumable', resumeHref: URL_OK, cancellable: true });
    });

    it('trusts the server state and cancellable flag, whatever the window instant says', () => {
        // Arrange: a window instant long past, but the server (its injected clock) says open
        const view = resolvePendingAuthorizationView({
            pendingAuthorization: block({ windowEndsAt: '2020-01-01T00:00:00.000Z' })
        });

        // Assert
        expect(view.kind).toBe('resumable');
    });

    it('maps every non-open server state to its own view and keeps the cancellable flag', () => {
        for (const state of ['expired', 'preparing', 'unavailable'] as const) {
            for (const cancellable of [true, false]) {
                expect(
                    resolvePendingAuthorizationView({
                        pendingAuthorization: block({ state, cancellable, checkoutUrl: null })
                    })
                ).toEqual(
                    state === 'unavailable'
                        ? { kind: state, cancellable, rejection: null }
                        : { kind: state, cancellable }
                );
            }
        }
    });

    it('TEST:2728:9 carries the refused creation on an unavailable attempt only', () => {
        // Arrange
        const rejection = {
            cause: 'PAYER_EMAIL_NOT_ACCEPTED' as const,
            payerEmail: 'payer@example.test',
            billingOptionId: '123e4567-e89b-42d3-a456-426614172728'
        };

        // Act
        const unavailable = resolvePendingAuthorizationView({
            pendingAuthorization: {
                ...block({ state: 'unavailable', checkoutUrl: null }),
                rejection
            }
        });
        const expired = resolvePendingAuthorizationView({
            pendingAuthorization: { ...block({ state: 'expired', checkoutUrl: null }), rejection }
        });

        // Assert
        expect(unavailable).toEqual({ kind: 'unavailable', cancellable: true, rejection });
        expect(expired).toEqual({ kind: 'expired', cancellable: true });
    });

    it('degrades an open attempt whose link fails the browser check to unavailable', () => {
        for (const checkoutUrl of [
            null,
            'not a url',
            'javascript:alert(1)',
            'http://www.mercadopago.com.ar/x',
            'https://evil.example/subscriptions/checkout',
            'https://mercadopago.com.ar.evil.example/x'
        ]) {
            expect(
                resolvePendingAuthorizationView({ pendingAuthorization: block({ checkoutUrl }) })
            ).toEqual({ kind: 'unavailable', cancellable: true, rejection: null });
        }
    });

    it('reads a missing block as unavailable and not cancellable', () => {
        for (const pendingAuthorization of [null, undefined]) {
            expect(resolvePendingAuthorizationView({ pendingAuthorization })).toEqual({
                kind: 'unavailable',
                cancellable: false,
                rejection: null
            });
        }
    });
});

describe('HOS-2714: isMercadoPagoCheckoutUrl', () => {
    it('accepts https Mercado Pago hosts and their subdomains only', () => {
        expect(isMercadoPagoCheckoutUrl({ checkoutUrl: URL_OK })).toBe(true);
        expect(isMercadoPagoCheckoutUrl({ checkoutUrl: 'https://mercadopago.com/x' })).toBe(true);
        expect(isMercadoPagoCheckoutUrl({ checkoutUrl: 'https://notmercadopago.com/x' })).toBe(
            false
        );
    });
});
