/**
 * Reads one receipt through its emailed access token (HOS-2765).
 *
 * The token is a capability for ONE receipt: the lookup matches the token hash,
 * the receipt id from the URL, the revocation flag and the expiry in a single
 * query, then reads the receipt scoped to the token's user. Anything that does
 * not match (unknown, altered, expired, revoked, another receipt's token) is
 * `null`, the same answer as a receipt that does not exist.
 *
 * @module services/payment-receipt/receipt-token-read
 */

import { and, eq, getDb, gt, isNull, receiptAccessTokens } from '@repo/db';
import { hashReceiptAccessToken } from '@repo/service-core';
import { type OwnReceipt, readOwnReceipt } from './receipt-read.js';

/**
 * @param input.receiptId - The receipt id from the URL.
 * @param input.token - The raw token from the request.
 * @param input.now - Current instant (injected for tests).
 * @returns The receipt, or `null` when the token does not open it.
 */
export async function readReceiptByAccessToken(input: {
    readonly receiptId: string;
    readonly token: string;
    readonly now?: Date;
}): Promise<OwnReceipt | null> {
    const [row] = await getDb()
        .select({ userId: receiptAccessTokens.userId })
        .from(receiptAccessTokens)
        .where(
            and(
                eq(
                    receiptAccessTokens.tokenHash,
                    hashReceiptAccessToken({ token: input.token }).hash
                ),
                eq(receiptAccessTokens.receiptId, input.receiptId),
                isNull(receiptAccessTokens.revokedAt),
                gt(receiptAccessTokens.expiresAt, input.now ?? new Date())
            )
        )
        .limit(1);
    if (!row) return null;
    return readOwnReceipt({ receiptId: input.receiptId, userId: row.userId });
}
