/**
 * Opens one receipt PDF with the token of the payment email (HOS-2765).
 *
 * ```
 * GET /api/v1/public/billing-subscription/receipts/{receiptId}/pdf
 *     X-Receipt-Token: <token>
 * ```
 *
 * Owner decision (03/12/2026): the «Ver recibo» button opens the PDF with no
 * login. The token is a capability for that one receipt and nothing else: it
 * starts no session. It travels in a header, never in the URL, so it stays out
 * of access logs. Every miss (no header, malformed id or token, unknown, altered, expired,
 * revoked, or a token of another receipt) answers the same 404, which never
 * confirms that the receipt exists (`apps/api/docs/error-contract.md`).
 *
 * @module routes/billing-subscription/public/receipt-by-token
 */

import { ReceiptAccessTokenSchema } from '@repo/schemas';
import { entityNotFoundError } from '@repo/service-core';
import { z } from 'zod';
import {
    EMPTY_RECEIPT_DETAILS,
    type ReceiptDetails,
    readReceiptDetails
} from '../../../services/payment-receipt/receipt-details-read';
import { buildReceiptResponse } from '../../../services/payment-receipt/receipt-response';
import { readReceiptByAccessToken } from '../../../services/payment-receipt/receipt-token-read';
import { apiLogger } from '../../../utils/logger';
import { createPublicRoute } from '../../../utils/route-factory';

/** Request header that carries the raw token. */
export const RECEIPT_TOKEN_HEADER = 'x-receipt-token';

/**
 * The id is validated in the handler, not by the route schema: a schema failure is the
 * router's 400, which would tell a prober apart from every other miss.
 */
const RECEIPT_ID = z.string().uuid();

/** Download one receipt as a PDF with its emailed access token. */
export const publicGetReceiptPdfByTokenRoute = createPublicRoute({
    method: 'get',
    path: '/receipts/{receiptId}/pdf',
    summary: 'Open a payment receipt with its emailed token',
    description:
        'Returns the PDF of one receipt when X-Receipt-Token is a valid token for that receipt. Any other case answers 404.',
    tags: ['Billing subscriptions'],
    requestParams: { receiptId: z.string().max(64) },
    responseSchema: z.null(),
    handler: async (ctx, params): Promise<Response> => {
        const token = ctx.req.header(RECEIPT_TOKEN_HEADER);
        const receiptId = RECEIPT_ID.safeParse(params.receiptId);
        if (!receiptId.success || !ReceiptAccessTokenSchema.safeParse(token).success)
            throw entityNotFoundError({ entityName: 'Receipt' });
        const receipt = await readReceiptByAccessToken({
            receiptId: receiptId.data,
            token: token as string
        });
        if (!receipt) throw entityNotFoundError({ entityName: 'Receipt' });
        let details: ReceiptDetails = EMPTY_RECEIPT_DETAILS;
        try {
            details = await readReceiptDetails({ receipt });
        } catch (error) {
            apiLogger.warn(
                {
                    receiptId: receipt.id,
                    error: error instanceof Error ? error.message : String(error)
                },
                'Receipt details could not be read; rendering the receipt row alone'
            );
        }
        const response = await buildReceiptResponse({ receipt, details });
        response.headers.set('Referrer-Policy', 'no-referrer');
        return response;
    },
    options: { customRateLimit: { requests: 20, windowMs: 60_000 } }
});
