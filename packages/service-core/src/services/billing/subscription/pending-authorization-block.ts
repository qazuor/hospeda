/**
 * @file pending-authorization-block.ts
 * @description What Mi suscripción offers on a `PENDING_AUTHORIZATION` row (HOS-2714), and why
 * the provider refused its creation when it did (HOS-2728). Split out of `read-own-plan-state.ts`
 * (re-exported there) so that reader stays under the file-size limit.
 */

import type { LiveCommitment } from '@repo/db';
import type { SignupRejectionCause } from '@repo/schemas';
import {
    readCreationRejectionCause,
    readResumableCheckoutUrl,
    resolvePendingAttemptCancellability
} from './resolve-live-commitment';

/** What the own-subscriptions read exposes for a `PENDING_AUTHORIZATION` row (HOS-2714). */
export interface PendingAuthorizationBlock {
    readonly state: 'open' | 'expired' | 'preparing' | 'unavailable';
    readonly cancellable: boolean;
    readonly checkoutUrl: string | null;
    readonly windowEndsAt: string | null;
    /**
     * HOS-2728: why the provider refused to create the authorization, with what a retry needs.
     * Present only in `unavailable` while the window is open; absent otherwise.
     */
    readonly rejection?: {
        readonly cause: SignupRejectionCause;
        /** The email the payer DECLARED for this attempt; never a confirmed one. */
        readonly payerEmail: string | null;
        readonly billingOptionId: string;
    };
}

/**
 * Resolves, with the caller's injected clock, what a `PENDING_AUTHORIZATION` row offers.
 *
 * `state` is decided in this order: a creation that has not completed is `preparing`; a closed
 * window is `expired`; a stored, still-open link is `open`; anything else (rejected or unapplied
 * creation, manual row, no stored window) is `unavailable`. The link is exposed only in `open`.
 * A refused creation in `unavailable` also carries `rejection` (HOS-2728): the measured cause
 * and what a retry sends to S1.
 * `cancellable` is the predicate S40 itself runs on the row, so the page cannot offer a
 * cancellation S40 refuses on those grounds. Nothing here calls the provider or writes.
 *
 * @param input.commitment - The row with its newest creation key and provider link, or null.
 * @param input.windowEndsAt - When the authorization window closes, when stored.
 * @param input.now - The caller's clock instant.
 * @returns The block the own-subscriptions read exposes.
 */
export function buildPendingAuthorization(input: {
    readonly commitment: LiveCommitment | null;
    readonly windowEndsAt: Date | null;
    readonly now: Date;
}): PendingAuthorizationBlock {
    const { commitment, windowEndsAt, now } = input;
    const cancellable = commitment
        ? resolvePendingAttemptCancellability({ commitment }).cancellable
        : false;
    const windowIso = windowEndsAt?.toISOString() ?? null;
    const key = commitment?.idempotencyKey;
    if (!commitment || !key || key.completedAt === null)
        return { state: 'preparing', cancellable, checkoutUrl: null, windowEndsAt: windowIso };
    if (windowEndsAt !== null && windowEndsAt <= now)
        return { state: 'expired', cancellable, checkoutUrl: null, windowEndsAt: windowIso };
    const checkoutUrl =
        windowEndsAt !== null && commitment.subscription.paymentMethod !== 'MANUAL'
            ? readResumableCheckoutUrl({ commitment })
            : null;
    if (checkoutUrl) return { state: 'open', cancellable, checkoutUrl, windowEndsAt: windowIso };
    // HOS-2728: a refused creation says why, and carries what S1 needs to retry on this row.
    const cause = readCreationRejectionCause({ result: key.result });
    const { billingOptionId, declaredPayerEmail } = commitment.subscription;
    return {
        state: 'unavailable',
        cancellable,
        checkoutUrl: null,
        windowEndsAt: windowIso,
        ...(cause !== null && windowEndsAt !== null && billingOptionId
            ? {
                  rejection: {
                      cause,
                      payerEmail: declaredPayerEmail ?? null,
                      billingOptionId
                  }
              }
            : {})
    };
}
