/**
 * The activation link of a customer who has not claimed their account, sent once after their
 * agreement is activated (HOS-3371, AC-18.5). The daily sweep covers a run that never got here.
 *
 * @module services/agreement-offer/send-claim-link-after-activation
 */

import { getClock } from '../../utils/clock';
import { resendClaimLink } from '../account-claim/client-account.service';

/**
 * Sends the claim link when this account is still owed it: a claimed, closed or blocked
 * account, or one that already got a link, receives nothing.
 *
 * @param input.userId - The customer of the activated agreement
 */
export async function sendClaimLinkAfterActivation(input: {
    readonly userId: string;
}): Promise<void> {
    await resendClaimLink({ userId: input.userId, now: getClock().clock.now(), onlyFirst: true });
}
