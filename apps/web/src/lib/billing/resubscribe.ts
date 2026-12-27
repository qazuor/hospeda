/** The guided way back from a suspended subscription: end it, then choose a plan again. */
import { type PricingSituationVertical, PricingSituationVerticalSchema } from '@repo/schemas';
import type { billingSubscriptionApi } from '@/lib/api/endpoints-protected';
import { parseCancellationPreview, parseOwnSubscriptions } from './self-cancel';

/** What the guided cancellation ended in. Only `READY` may lead to a new subscription. */
export type ResubscribeOutcome =
    | { readonly kind: 'READY' }
    /** A late payment made it active again, so nothing was cancelled from here. */
    | { readonly kind: 'REACTIVATED' }
    /** The subscription was no longer suspended, so nothing was cancelled from here. */
    | { readonly kind: 'STATE_CHANGED' }
    | { readonly kind: 'NOT_CANCELLED' }
    /** The cancellation was accepted, but the service goes on until that date. */
    | { readonly kind: 'SERVICE_CONTINUES'; readonly endsAt: string | null }
    /** Cancelled here, but the provider has not confirmed that the old charge is cut. */
    | { readonly kind: 'CHARGE_UNCONFIRMED' }
    /** Cancelled, but a new subscription is not open in this vertical, or that is unknown. */
    | { readonly kind: 'SIGNUP_NOT_OPEN' };

interface OfferRow {
    readonly status: string;
    readonly paymentMethod: string;
    readonly vertical: string;
    readonly succession?: { readonly checkoutOpen: boolean } | null;
}

/**
 * Resolves the vertical in which a suspended subscription can be replaced by a new one.
 *
 * A manual payer reactivates by paying the installment, an open plan change is already the way
 * back, and a granted vertical refuses a purchase, so none of them gets the offer.
 *
 * @param input.row - The subscription on the card.
 * @param input.grantedVerticals - Verticals covered by a permanent grant.
 * @returns The vertical to resubscribe in, or `null` when the act is not offered.
 */
export function resolveResubscribeVertical({
    row,
    grantedVerticals
}: {
    readonly row: OfferRow;
    readonly grantedVerticals: readonly string[];
}): PricingSituationVertical | null {
    if (row.status !== 'SUSPENDED' || row.paymentMethod !== 'CARD') return null;
    if (row.succession?.checkoutOpen || grantedVerticals.includes(row.vertical)) return null;
    const vertical = PricingSituationVerticalSchema.safeParse(row.vertical);
    return vertical.success ? vertical.data : null;
}

/** The status the server found instead of the confirmed one, when it says so. */
function readCurrentStatus({ details }: { readonly details: unknown }): string | null {
    return details &&
        typeof details === 'object' &&
        'currentStatus' in details &&
        typeof details.currentStatus === 'string'
        ? details.currentStatus
        : null;
}

/**
 * Cancels a suspended subscription with the existing act and tells whether a new one may start.
 *
 * It fails closed so that two charges can never be live: `READY` needs the cancellation to have
 * ended the service now, the provider to have confirmed that the old charge is cut, no other
 * subscription of the vertical in the owner's list, and the server to answer that the vertical is
 * open for a new subscription.
 *
 * @param input.api - The subscription client.
 * @param input.subscriptionId - The suspended subscription.
 * @param input.vertical - Its vertical.
 * @returns What happened; every value but `READY` keeps the person on the page.
 */
export async function cancelToResubscribe({
    api,
    subscriptionId,
    vertical
}: {
    readonly api: Pick<
        typeof billingSubscriptionApi,
        'cancellationPreview' | 'cancel' | 'listMine' | 'pricingSituation'
    >;
    readonly subscriptionId: string;
    readonly vertical: PricingSituationVertical;
}): Promise<ResubscribeOutcome> {
    // A late payment can reactivate it: cancelling then would schedule the end of a paid service.
    let origin: string | undefined;
    try {
        const result = await api.cancellationPreview({ subscriptionId });
        if (!result.ok && result.error.status === 409) return { kind: 'STATE_CHANGED' };
        origin = parseCancellationPreview({ result })?.origin;
    } catch {
        return { kind: 'NOT_CANCELLED' };
    }
    if (origin === undefined) return { kind: 'NOT_CANCELLED' };
    if (origin === 'ACTIVE') return { kind: 'REACTIVATED' };
    if (origin !== 'SUSPENDED') return { kind: 'STATE_CHANGED' };

    let cancelled: Awaited<ReturnType<typeof api.cancel>>;
    try {
        cancelled = await api.cancel({ subscriptionId, expectedStatus: 'SUSPENDED' });
    } catch {
        return { kind: 'NOT_CANCELLED' };
    }
    if (!cancelled.ok) {
        if (cancelled.error.status !== 409) return { kind: 'NOT_CANCELLED' };
        const isActive = readCurrentStatus({ details: cancelled.error.details }) === 'ACTIVE';
        return { kind: isActive ? 'REACTIVATED' : 'STATE_CHANGED' };
    }
    const { outcome, serviceEndsAt, chargesStopped } = cancelled.data;
    if (outcome === 'SCHEDULED' || outcome === 'ALREADY_SCHEDULED')
        return { kind: 'SERVICE_CONTINUES', endsAt: serviceEndsAt };
    if (chargesStopped !== true) return { kind: 'CHARGE_UNCONFIRMED' };

    try {
        const own = parseOwnSubscriptions({ result: await api.listMine({}) });
        // A declined first charge is over: it holds no charge and does not block a signup.
        const nothingLive = own?.subscriptions.every(
            (row) => row.vertical !== vertical || row.status === 'CHARGE_DECLINED'
        );
        const situation = await api.pricingSituation({ vertical });
        const isOpen =
            situation.ok &&
            (situation.data.situation === 'CHECKOUT' || situation.data.situation === 'FIRST_USE');
        return { kind: nothingLive && isOpen ? 'READY' : 'SIGNUP_NOT_OPEN' };
    } catch {
        return { kind: 'SIGNUP_NOT_OPEN' };
    }
}
