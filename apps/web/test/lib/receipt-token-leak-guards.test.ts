/**
 * @file receipt-token-leak-guards.test.ts
 * @description HOS-2765: the receipt token must survive the final security-header pass
 * as `no-referrer`, and must never reach an analytics payload.
 */
import { describe, expect, it } from 'vitest';
import { stripReceiptToken } from '../../src/lib/analytics/umami-pageview';
import { applySecurityHeaders } from '../../src/lib/security-headers';

describe('applySecurityHeaders keeps a declared no-referrer', () => {
    it('does not weaken no-referrer to the baseline policy', () => {
        const headers = new Headers({ 'Referrer-Policy': 'no-referrer' });
        applySecurityHeaders({ headers, pathname: '/es/mi-cuenta/recibos/x/' });
        expect(headers.get('Referrer-Policy')).toBe('no-referrer');
        expect(headers.get('X-Content-Type-Options')).toBe('nosniff');
    });

    it('still sets the baseline policy on every other response', () => {
        const headers = new Headers();
        applySecurityHeaders({ headers, pathname: '/es/' });
        expect(headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    });
});

describe('stripReceiptToken', () => {
    it('drops `t` on receipt URLs, absolute or relative, keeping the other params', () => {
        expect(
            stripReceiptToken({
                url: 'https://hospeda.test/es/mi-cuenta/recibos/abc/?t=SECRET&x=1'
            })
        ).toBe('https://hospeda.test/es/mi-cuenta/recibos/abc/?x=1');
        expect(stripReceiptToken({ url: '/es/mi-cuenta/recibos/abc/?t=SECRET' })).toBe(
            '/es/mi-cuenta/recibos/abc/'
        );
    });

    it('leaves every other URL untouched', () => {
        const url = 'https://hospeda.test/es/alojamientos/?t=1';
        expect(stripReceiptToken({ url })).toBe(url);
    });
});
