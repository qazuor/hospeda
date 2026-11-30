import { describe, expect, it } from 'vitest';
import { resolvePendingAuthorizationView } from '@/lib/billing/pending-authorization';

const NOW = new Date('2026-11-30T12:00:00.000Z');
const URL_OK = 'https://www.mercadopago.com.ar/subscriptions/checkout?preapproval_id=abc';

describe('HOS-2714: resolvePendingAuthorizationView', () => {
    it('offers the stored link while the window is open', () => {
        // Act
        const view = resolvePendingAuthorizationView({
            pendingAuthorization: { checkoutUrl: URL_OK, windowEndsAt: '2026-12-02T12:00:00.000Z' },
            now: NOW
        });

        // Assert
        expect(view).toEqual({ kind: 'resumable', resumeHref: URL_OK });
    });

    it('says the attempt is over once the window has closed, even when a link is still sent', () => {
        // Act
        const view = resolvePendingAuthorizationView({
            pendingAuthorization: { checkoutUrl: URL_OK, windowEndsAt: '2026-11-30T12:00:00.000Z' },
            now: NOW
        });

        // Assert
        expect(view).toEqual({ kind: 'expired' });
    });

    it('falls back to cancel-only when no usable link was stored', () => {
        // Act + Assert
        for (const pendingAuthorization of [
            { checkoutUrl: null, windowEndsAt: '2026-12-02T12:00:00.000Z' },
            { checkoutUrl: 'javascript:alert(1)', windowEndsAt: null },
            { checkoutUrl: 'not a url', windowEndsAt: null },
            null,
            undefined
        ]) {
            expect(resolvePendingAuthorizationView({ pendingAuthorization, now: NOW })).toEqual({
                kind: 'noLink'
            });
        }
    });
});
