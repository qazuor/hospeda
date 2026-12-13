/**
 * The emailed-token receipt route (HOS-2765): the token is a capability for one
 * receipt, every miss is the same 404, and the response is never cacheable.
 */

import { RoleEnum } from '@repo/schemas';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createErrorHandler } from '../../../src/middlewares/response';
import { publicGetReceiptPdfByTokenRoute } from '../../../src/routes/billing-subscription/public/receipt-by-token';
import type { AppBindings } from '../../../src/types';
import { redactSecretPaths } from '../../../src/utils/redact-secret-path';

const mocks = vi.hoisted(() => ({ readByToken: vi.fn(), readDetails: vi.fn() }));
vi.mock('../../../src/services/payment-receipt/receipt-token-read', () => ({
    readReceiptByAccessToken: mocks.readByToken
}));
vi.mock('../../../src/services/payment-receipt/receipt-details-read', async (importOriginal) => ({
    ...(await importOriginal<
        typeof import('../../../src/services/payment-receipt/receipt-details-read')
    >()),
    readReceiptDetails: mocks.readDetails
}));

const RECEIPT = '33333333-3333-4333-8333-333333333333';
const TOKEN = 'A'.repeat(43);
const stored = {
    id: RECEIPT,
    receiptNumber: 7,
    issuedAt: new Date('2026-11-01T12:00:00.000Z'),
    payerName: 'Ana',
    payerEmail: 'ana@example.com',
    amountMinor: 500000,
    currency: 'ARS',
    concept: { kind: 'PLAN', name: 'Pro' }
};

function app() {
    const router = new Hono<AppBindings>();
    router.onError(createErrorHandler());
    router.use((ctx, next) => {
        ctx.set('actor', { id: crypto.randomUUID(), roles: [RoleEnum.GUEST], permissions: [] });
        return next();
    });
    router.route('/public/billing-subscription', publicGetReceiptPdfByTokenRoute);
    return router;
}

const path = `/public/billing-subscription/receipts/${RECEIPT}/pdf`;

beforeEach(() => {
    vi.clearAllMocks();
    mocks.readByToken.mockImplementation(
        async ({ receiptId, token }: { receiptId: string; token: string }) =>
            receiptId === RECEIPT && token === TOKEN ? stored : null
    );
    mocks.readDetails.mockResolvedValue({
        accountName: 'Ana',
        accountEmail: 'ana@example.com',
        vertical: 'accommodation',
        productName: 'Pro',
        cycle: 'monthly',
        periodStart: new Date('2026-11-01T03:00:00.000Z'),
        periodEnd: new Date('2026-12-01T03:00:00.000Z'),
        method: 'MERCADOPAGO',
        operationId: '123',
        paidAt: new Date('2026-11-01T12:00:00.000Z'),
        promoCodes: [],
        planTrusted: true
    });
});

describe('GET public receipts/{id}/pdf with X-Receipt-Token', () => {
    it('serves the PDF without a session, never cacheable and without a Referer', async () => {
        const response = await app().request(path, { headers: { 'x-receipt-token': TOKEN } });
        expect(response.status).toBe(200);
        expect(response.headers.get('Content-Type')).toBe('application/pdf');
        expect(response.headers.get('Cache-Control')).toBe('private, no-store');
        expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
        const bytes = new Uint8Array(await response.arrayBuffer());
        expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
        expect(mocks.readByToken).toHaveBeenCalledWith({ receiptId: RECEIPT, token: TOKEN });
    });

    it('answers a wrong, altered, malformed or missing token with one and the same 404', async () => {
        const caller = app();
        const attempts = [
            { 'x-receipt-token': 'B'.repeat(43) },
            { 'x-receipt-token': 'short' },
            { 'x-receipt-token': `${TOKEN}A` },
            {} as Record<string, string>
        ];
        const bodies: unknown[] = [];
        for (const headers of attempts) {
            const response = await caller.request(path, { headers });
            expect(response.status).toBe(404);
            bodies.push((await response.json()).error);
        }
        expect(new Set(bodies.map((b) => JSON.stringify(b))).size).toBe(1);
        expect(mocks.readDetails).not.toHaveBeenCalled();
    });

    it('answers a malformed receipt id with the same 404, not the router 400', async () => {
        const response = await app().request(
            '/public/billing-subscription/receipts/not-a-uuid/pdf',
            {
                headers: { 'x-receipt-token': TOKEN }
            }
        );
        expect(response.status).toBe(404);
        expect(mocks.readByToken).not.toHaveBeenCalled();
    });

    it.each([
        ['a one-character id', '1'],
        ['a 64-character id', 'a'.repeat(64)],
        ['an overlong id', 'a'.repeat(65)],
        ['a very long id', 'a'.repeat(2000)]
    ])('answers %s with the same 404, never the router 400', async (_name, id) => {
        const response = await app().request(`/public/billing-subscription/receipts/${id}/pdf`, {
            headers: { 'x-receipt-token': TOKEN }
        });
        expect(response.status).toBe(404);
    });

    it('shares one rate-limit key across receipt ids (the id is redacted from the path)', () => {
        const key = (id: string) =>
            redactSecretPaths({ value: `/api/v1/public/billing-subscription/receipts/${id}/pdf` });
        expect(key(RECEIPT)).toBe(key(crypto.randomUUID()));
        expect(key(RECEIPT)).not.toContain(RECEIPT);
    });

    it('answers the token of another receipt with 404', async () => {
        const response = await app().request(
            `/public/billing-subscription/receipts/${crypto.randomUUID()}/pdf`,
            { headers: { 'x-receipt-token': TOKEN } }
        );
        expect(response.status).toBe(404);
    });
});
