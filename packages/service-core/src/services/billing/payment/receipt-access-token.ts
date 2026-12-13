/**
 * Capability token behind the «Ver recibo» link of the payment email (HOS-2765).
 *
 * The raw token is 32 random bytes, URL-safe (shape: `ReceiptAccessTokenSchema` in
 * `@repo/schemas`). It is minted by the outbox dispatcher per send attempt and lives
 * only in memory and in the rendered email, never in a stored payload.
 * The database keeps its SHA-256 hash, scoped to one receipt and one user.
 *
 * @module services/billing/payment/receipt-access-token
 */

import { createHash, randomBytes } from 'node:crypto';
import type { DrizzleClient } from '@repo/db';

/** How long the emailed link keeps working: 90 days (owner-changeable default). */
export const RECEIPT_ACCESS_TOKEN_TTL_MS = 90 * 24 * 60 * 60 * 1000;

/**
 * SHA-256 hex digest of a raw token. A high-entropy random token needs no salt.
 *
 * @param input.token - The raw token as it appears in the link.
 */
export function hashReceiptAccessToken(input: { readonly token: string }): {
    readonly hash: string;
} {
    return { hash: createHash('sha256').update(input.token).digest('hex') };
}

/**
 * Mints a token for one receipt and stores its hash.
 *
 * @param input.tx - The database client or transaction.
 * @param input.receiptId - The only receipt the token opens.
 * @param input.userId - The receipt's owner; reads are scoped to them.
 * @param input.now - Issue instant (injected clock).
 * @returns The raw token, to be put in the email and nowhere else.
 */
export async function issueReceiptAccessToken(input: {
    readonly tx: DrizzleClient;
    readonly receiptId: string;
    readonly userId: string;
    readonly now: Date;
}): Promise<{ readonly token: string }> {
    const { receiptAccessTokens } = await import('@repo/db');
    const token = randomBytes(32).toString('base64url');
    await input.tx.insert(receiptAccessTokens).values({
        receiptId: input.receiptId,
        userId: input.userId,
        tokenHash: hashReceiptAccessToken({ token }).hash,
        expiresAt: new Date(input.now.getTime() + RECEIPT_ACCESS_TOKEN_TTL_MS)
    });
    return { token };
}
