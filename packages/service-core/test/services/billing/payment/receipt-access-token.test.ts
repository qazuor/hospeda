import { readFileSync } from 'node:fs';
import { join } from 'node:path';
// HOS-3034: a static import on purpose. `issueReceiptAccessToken` loads `@repo/db`
// lazily (`await import`), and a cold load of that module graph took 2.3-3.7 s under CPU
// contention. That cost was billed to the first test's 5 s timeout and tipped it over
// on a loaded CI shard. Importing it here moves the load to file collection, which no
// per-test timeout covers, and lets the test assert the real table is the insert target.
import { type DrizzleClient, receiptAccessTokens } from '@repo/db';
import { RECEIPT_ACCESS_TOKEN_PATTERN } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import {
    hashReceiptAccessToken,
    issueReceiptAccessToken,
    RECEIPT_ACCESS_TOKEN_TTL_MS
} from '../../../../src/services/billing/payment/receipt-access-token';

describe('HOS-2765 receipt access token', () => {
    it('stores only the hash, scoped to the receipt and user, expiring after the TTL', async () => {
        const values = vi.fn(async () => undefined);
        const tx = { insert: vi.fn(() => ({ values })) } as unknown as DrizzleClient;
        const now = new Date('2026-12-01T00:00:00.000Z');

        const { token } = await issueReceiptAccessToken({ tx, receiptId: 'r1', userId: 'u1', now });

        expect(token).toMatch(RECEIPT_ACCESS_TOKEN_PATTERN);
        expect(tx.insert).toHaveBeenCalledWith(receiptAccessTokens);
        const stored = (values.mock.calls[0] as unknown as [Record<string, unknown>])[0];
        expect(stored).toEqual({
            receiptId: 'r1',
            userId: 'u1',
            tokenHash: hashReceiptAccessToken({ token }).hash,
            expiresAt: new Date(now.getTime() + RECEIPT_ACCESS_TOKEN_TTL_MS)
        });
        expect(JSON.stringify(stored)).not.toContain(token);
    });

    it('mints a different token every time', async () => {
        const tx = {
            insert: () => ({ values: async () => undefined })
        } as unknown as DrizzleClient;
        const a = await issueReceiptAccessToken({
            tx,
            receiptId: 'r',
            userId: 'u',
            now: new Date()
        });
        const b = await issueReceiptAccessToken({
            tx,
            receiptId: 'r',
            userId: 'u',
            now: new Date()
        });
        expect(a.token).not.toBe(b.token);
        expect(RECEIPT_ACCESS_TOKEN_TTL_MS).toBe(90 * 24 * 60 * 60 * 1000);
    });

    it('is never written to the stored outbox payload of the credited-payment notice', () => {
        const source = readFileSync(
            join(__dirname, '../../../../src/services/billing/payment/credit-payment.service.ts'),
            'utf8'
        );
        expect(source).not.toMatch(/receiptToken|issueReceiptAccessToken/);
    });
});
