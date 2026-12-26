/**
 * The mail log, able to recognise the bounced address of a closed account (HOS-4494).
 *
 * Bounced rows are kept forever so that nobody writes again to a mailbox that does not
 * exist. When the account closes, its address is replaced there by a fingerprint, and a later
 * bounce is recorded with it too; whoever asks for or records a bounce has to go through this
 * log, which adds the fingerprint.
 *
 * @module services/email-outbox/bounced-address-log
 */

import { createHmac } from 'node:crypto';
import { type NotificationLogModel, notificationLogModel } from '@repo/db';
import { env } from '../../utils/env';

/**
 * Keyed fingerprint of an address: HMAC-SHA256 of it, trimmed and in lower case. A hash
 * without a key would not do, since anybody could try addresses until one matches.
 *
 * The key is `HOSPEDA_BETTER_AUTH_SECRET`, told apart by the label. If that secret rotates,
 * the fingerprints already stored stop matching: the address is tried once more, bounces,
 * and is recorded again. That is accepted; there is no way to recompute them.
 *
 * Never log it nor return it in a response.
 *
 * @param input.address - The address.
 * @returns 64 hexadecimal characters.
 */
export const fingerprintAddress = ({ address }: { readonly address: string }): string => {
    const secret = env.HOSPEDA_BETTER_AUTH_SECRET;
    if (!secret) throw new Error('HOSPEDA_BETTER_AUTH_SECRET is required to fingerprint a mail');
    return createHmac('sha256', secret)
        .update(`bounced-address:v1:${address.trim().toLowerCase()}`)
        .digest('hex');
};

/** What the outbox sender and the provider webhook use of the mail log. */
export const bouncedAddressLog: Pick<
    NotificationLogModel,
    'recordEmailAttempt' | 'hasHardBounce' | 'countSentByClassSince' | 'recordProviderHardBounce'
> = {
    recordEmailAttempt: (input) =>
        notificationLogModel.recordEmailAttempt({
            ...input,
            recipientFingerprint: fingerprintAddress({ address: input.recipient })
        }),
    countSentByClassSince: (input) => notificationLogModel.countSentByClassSince(input),
    hasHardBounce: (input) =>
        notificationLogModel.hasHardBounce({
            ...input,
            recipientFingerprint: fingerprintAddress({ address: input.recipient })
        }),
    recordProviderHardBounce: (input) =>
        notificationLogModel.recordProviderHardBounce({
            ...input,
            recipientFingerprint: fingerprintAddress({ address: input.recipient })
        })
};
