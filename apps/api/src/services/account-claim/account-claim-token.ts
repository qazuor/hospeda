/**
 * Tokens of the claim flow (HOS-354 §6.7). They are derived from the server secret and an id,
 * so the mail queue only stores the id: the token itself is written nowhere, and the database
 * keeps its SHA-256.
 *
 * @module services/account-claim/account-claim-token
 */

import { createHash, createHmac } from 'node:crypto';
import { env } from '../../utils/env';

const derive = (label: string): string => {
    const secret = env.HOSPEDA_BETTER_AUTH_SECRET;
    if (!secret) throw new Error('HOSPEDA_BETTER_AUTH_SECRET is required to sign claim links');
    return createHmac('sha256', secret).update(label).digest('base64url');
};

/** SHA-256 hex digest of a token. */
export const digestClaimToken = (input: { readonly token: string }): string =>
    createHash('sha256').update(input.token).digest('hex');

/** The token of an invite. Whoever has it can claim the account. */
export const claimTokenOf = (input: { readonly inviteId: string }): string =>
    derive(`account-claim:v1:${input.inviteId}`);

/**
 * The token that previews one listing from the claim page, and gives nothing else. It belongs to
 * one invite: whoever got a link by mistake sees nothing once it is replaced.
 */
export const claimPreviewTokenOf = (input: {
    readonly inviteId: string;
    readonly listingId: string;
}): string => derive(`account-claim-preview:v1:${input.inviteId}:${input.listingId}`);
