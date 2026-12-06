/**
 * The receipt access token against the real tables (HOS-2765): the lookup honours the
 * receipt it was issued for, expiry (boundary), revocation, reuse and the owner scope,
 * and the FKs cascade. Same DB pattern as `own-receipts-read.test.ts`.
 */

import { eq, getDb, inArray, receiptAccessTokens, receipts } from '@repo/db';
import { issueReceiptAccessToken } from '@repo/service-core';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { readReceiptByAccessToken } from '../../../src/services/payment-receipt/receipt-token-read';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import { retireRevocationRouteRows, seedRevocable, seedUser } from './revocation-route-fixtures';

const issued: string[] = [];

beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
});
afterEach(async () => {
    if (issued.length > 0) {
        // Tokens cascade with their receipt.
        await getDb()
            .delete(receipts)
            .where(inArray(receipts.id, issued.splice(0)));
    }
    await retireRevocationRouteRows();
});
afterAll(async () => {
    await testDb.teardown();
});

async function issueReceipt(paymentId: string): Promise<string> {
    const [row] = await getDb()
        .insert(receipts)
        .values({
            paymentId,
            receiptNumber: 900_000_000 + Math.floor(Math.random() * 99_000_000),
            payerName: 'Owner',
            payerEmail: 'owner@example.test'
        })
        .returning({ id: receipts.id });
    if (!row) throw new Error('Expected receipt');
    issued.push(row.id);
    return row.id;
}

const NOW = new Date('2026-12-01T12:00:00.000Z');

async function tokenFor(receiptId: string, userId: string) {
    return (await issueReceiptAccessToken({ tx: getDb(), receiptId, userId, now: NOW })).token;
}

describe('receipt access token (HOS-2765)', () => {
    it('opens only the receipt it was issued for, and can be reused inside the window', async () => {
        const { ownerId, paymentId } = await seedRevocable();
        const other = await seedRevocable();
        const receiptId = await issueReceipt(paymentId);
        const otherReceiptId = await issueReceipt(other.paymentId);
        const token = await tokenFor(receiptId, ownerId);

        expect((await readReceiptByAccessToken({ receiptId, token, now: NOW }))?.id).toBe(
            receiptId
        );
        expect((await readReceiptByAccessToken({ receiptId, token, now: NOW }))?.id).toBe(
            receiptId
        );
        expect(
            await readReceiptByAccessToken({ receiptId: otherReceiptId, token, now: NOW })
        ).toBeNull();
        expect(
            await readReceiptByAccessToken({ receiptId, token: `${token.slice(0, 42)}x`, now: NOW })
        ).toBeNull();
    });

    it('stores only the hash of the token', async () => {
        const { ownerId, paymentId } = await seedRevocable();
        const receiptId = await issueReceipt(paymentId);
        const token = await tokenFor(receiptId, ownerId);
        const rows = await getDb()
            .select()
            .from(receiptAccessTokens)
            .where(eq(receiptAccessTokens.receiptId, receiptId));
        expect(rows).toHaveLength(1);
        expect(rows[0]?.tokenHash).not.toBe(token);
        expect(JSON.stringify(rows[0])).not.toContain(token);
    });

    it('expires exactly at expiresAt: valid one millisecond before, 404 at the boundary', async () => {
        const { ownerId, paymentId } = await seedRevocable();
        const receiptId = await issueReceipt(paymentId);
        const token = await tokenFor(receiptId, ownerId);
        const [row] = await getDb()
            .select({ expiresAt: receiptAccessTokens.expiresAt })
            .from(receiptAccessTokens)
            .where(eq(receiptAccessTokens.receiptId, receiptId));
        const expiresAt = row!.expiresAt;

        const before = new Date(expiresAt.getTime() - 1);
        expect(await readReceiptByAccessToken({ receiptId, token, now: before })).not.toBeNull();
        expect(await readReceiptByAccessToken({ receiptId, token, now: expiresAt })).toBeNull();
    });

    it('stops opening the receipt once revoked', async () => {
        const { ownerId, paymentId } = await seedRevocable();
        const receiptId = await issueReceipt(paymentId);
        const token = await tokenFor(receiptId, ownerId);
        await getDb()
            .update(receiptAccessTokens)
            .set({ revokedAt: NOW })
            .where(eq(receiptAccessTokens.receiptId, receiptId));
        expect(await readReceiptByAccessToken({ receiptId, token, now: NOW })).toBeNull();
    });

    it("is scoped to the token's user: a token minted for a stranger reads nothing", async () => {
        const { paymentId } = await seedRevocable();
        const receiptId = await issueReceipt(paymentId);
        const stranger = await seedUser('stranger');
        const token = await tokenFor(receiptId, stranger);
        expect(await readReceiptByAccessToken({ receiptId, token, now: NOW })).toBeNull();
    });

    it('is deleted with its receipt (ON DELETE CASCADE)', async () => {
        const { ownerId, paymentId } = await seedRevocable();
        const receiptId = await issueReceipt(paymentId);
        await tokenFor(receiptId, ownerId);
        await getDb().delete(receipts).where(eq(receipts.id, receiptId));
        const rows = await getDb()
            .select()
            .from(receiptAccessTokens)
            .where(eq(receiptAccessTokens.receiptId, receiptId));
        expect(rows).toHaveLength(0);
    });
});
