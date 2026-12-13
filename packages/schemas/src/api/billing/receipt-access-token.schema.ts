import { z } from 'zod';

/**
 * Length of an emailed receipt access token: 32 random bytes in base64url, no
 * padding (HOS-2765). The issuer, the web middleware and the API all validate
 * against this one definition, so a format change cannot leave them disagreeing.
 */
export const RECEIPT_ACCESS_TOKEN_LENGTH = 43;

/** Shape of a receipt access token: exactly 43 base64url characters. */
export const RECEIPT_ACCESS_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** A receipt access token as it travels in the email link and the request header. */
export const ReceiptAccessTokenSchema = z.string().regex(RECEIPT_ACCESS_TOKEN_PATTERN);
/** A receipt access token. */
export type ReceiptAccessToken = z.infer<typeof ReceiptAccessTokenSchema>;
