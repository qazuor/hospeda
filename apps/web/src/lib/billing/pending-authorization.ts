/**
 * @file pending-authorization.ts
 * @description What Mi suscripcion offers on a `PENDING_AUTHORIZATION` card (HOS-2714):
 * finish the payment in Mercado Pago when the stored link for THIS attempt is still good,
 * or explain that the attempt is over when it is not.
 *
 * The link is never rebuilt here. The API stores the sanitized approval link of the attempt
 * and exposes it while the authorization window is open; this module only decides which
 * of the three views the card shows. Starting a new attempt is a separate, explicit action.
 */
import { isDisplayableCheckoutUrl } from '@/lib/billing/signup-checkout';
import { resolveSafeExternalUrl } from '@/lib/safe-external-url';

/** The `pendingAuthorization` block of an own-subscriptions row. */
export interface PendingAuthorizationInput {
    readonly checkoutUrl: string | null;
    readonly windowEndsAt: string | null;
}

/** What the card shows for a checkout waiting for authorization. */
export type PendingAuthorizationView =
    /** The attempt is alive: offer to finish the payment. */
    | { readonly kind: 'resumable'; readonly resumeHref: string }
    /** The window closed: Mercado Pago no longer takes this payment. */
    | { readonly kind: 'expired' }
    /** The window is open but no usable link was stored: only cancelling is possible. */
    | { readonly kind: 'noLink' };

/**
 * Decide the view of a pending-authorization card.
 *
 * @param input.pendingAuthorization - The row's block, absent on an API that predates it.
 * @param input.now - The page's clock instant.
 * @returns `expired` once the window has closed, `resumable` with a safe external link when
 * the stored link is displayable, `noLink` otherwise.
 */
export function resolvePendingAuthorizationView({
    pendingAuthorization,
    now
}: {
    readonly pendingAuthorization: PendingAuthorizationInput | null | undefined;
    readonly now: Date;
}): PendingAuthorizationView {
    if (!pendingAuthorization) return { kind: 'noLink' };
    const { checkoutUrl, windowEndsAt } = pendingAuthorization;
    if (windowEndsAt !== null && new Date(windowEndsAt).getTime() <= now.getTime())
        return { kind: 'expired' };
    const resumeHref = resolveSafeExternalUrl(
        checkoutUrl && isDisplayableCheckoutUrl({ checkoutUrl }) ? checkoutUrl : undefined
    );
    return resumeHref ? { kind: 'resumable', resumeHref } : { kind: 'noLink' };
}
