/**
 * @file pending-authorization.ts
 * @description What Mi suscripcion offers on a `PENDING_AUTHORIZATION` card (HOS-2714).
 *
 * The server decides (`pendingAuthorization.state` and `.cancellable` on the own-subscriptions
 * row, resolved with its injected clock and the very predicate S40 runs), so this module never
 * compares dates and never promises an action the server refuses. It only maps that answer to a
 * view and re-checks that the stored link is something the browser may be sent to.
 */
import type { SignupRejectionCause } from '@repo/schemas';
import { isDisplayableCheckoutUrl } from '@/lib/billing/signup-checkout';
import { resolveSafeExternalUrl } from '@/lib/safe-external-url';

/**
 * Why the provider refused this attempt's newest creation (HOS-2728), with what a retry needs:
 * the option to start again and the email the refused attempt declared.
 */
export interface PendingAuthorizationRejection {
    readonly cause: SignupRejectionCause;
    readonly payerEmail: string | null;
    readonly billingOptionId: string;
}

/** The `pendingAuthorization` block of an own-subscriptions row. */
export interface PendingAuthorizationInput {
    readonly state: 'open' | 'expired' | 'preparing' | 'unavailable';
    readonly cancellable: boolean;
    readonly checkoutUrl: string | null;
    readonly windowEndsAt: string | null;
    readonly rejection?: PendingAuthorizationRejection;
}

/** What the card shows for a checkout waiting for authorization. */
export type PendingAuthorizationView =
    /** The attempt is alive: offer to finish the payment. */
    | { readonly kind: 'resumable'; readonly resumeHref: string; readonly cancellable: boolean }
    /** The window closed: Mercado Pago no longer takes this payment. */
    | { readonly kind: 'expired'; readonly cancellable: boolean }
    /** The payment is still being prepared: nothing to do yet but wait. */
    | { readonly kind: 'preparing'; readonly cancellable: boolean }
    /**
     * No usable link; cancelling is offered only when `cancellable`. `rejection` is set when the
     * provider refused the creation, so the card can offer to retry in place (HOS-2728).
     */
    | {
          readonly kind: 'unavailable';
          readonly cancellable: boolean;
          readonly rejection: PendingAuthorizationRejection | null;
      };

/**
 * Hosts a Mercado Pago approval link may point to. The API sanitizes the link before storing
 * it (G10) but keeps no host list, so this is the one place the web side names them.
 */
const MERCADO_PAGO_HOSTS: readonly string[] = ['mercadopago.com', 'mercadopago.com.ar'];

/** Whether a stored link is an `https:` Mercado Pago page, safe to send the payer to. */
export function isMercadoPagoCheckoutUrl({
    checkoutUrl
}: {
    readonly checkoutUrl: string;
}): boolean {
    if (!isDisplayableCheckoutUrl({ checkoutUrl })) return false;
    const { protocol, hostname } = new URL(checkoutUrl);
    return (
        protocol === 'https:' &&
        MERCADO_PAGO_HOSTS.some((host) => hostname === host || hostname.endsWith(`.${host}`))
    );
}

/**
 * Map the server's answer to the card's view.
 *
 * @param input.pendingAuthorization - The row's block; absent on an API that predates it, which
 * reads as `unavailable` and not cancellable (the safe, honest answer).
 * @returns `resumable` only when the server says `open` AND the link passes the host check;
 * otherwise the server's own state, with `open` degraded to `unavailable`.
 */
export function resolvePendingAuthorizationView({
    pendingAuthorization
}: {
    readonly pendingAuthorization: PendingAuthorizationInput | null | undefined;
}): PendingAuthorizationView {
    if (!pendingAuthorization) return { kind: 'unavailable', cancellable: false, rejection: null };
    const { state, cancellable, checkoutUrl } = pendingAuthorization;
    if (state === 'open') {
        const resumeHref =
            checkoutUrl && isMercadoPagoCheckoutUrl({ checkoutUrl })
                ? resolveSafeExternalUrl(checkoutUrl)
                : undefined;
        return resumeHref
            ? { kind: 'resumable', resumeHref, cancellable }
            : { kind: 'unavailable', cancellable, rejection: null };
    }
    if (state === 'unavailable') {
        return { kind: state, cancellable, rejection: pendingAuthorization.rejection ?? null };
    }
    return { kind: state, cancellable };
}
