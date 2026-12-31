import type { PricingSituationVertical } from '@repo/schemas';
import { billingSubscriptionApi } from '@/lib/api/endpoints-protected';
import { totalCourtesyMonths } from '@/lib/billing/my-subscription-notices';

/** What a plan card needs to know about the owner's subscription before offering a change. */
export interface PlanChangeOwnerNotice {
    /** The ACTIVE subscription the change applies to; `null` when none can change. */
    readonly subscriptionId: string | null;
    readonly promo: boolean;
    readonly checkoutOpen: boolean;
    readonly paymentMethod: 'CARD' | 'MANUAL';
    readonly courtesyMonths: number;
    readonly liveCourtesyMonths?: number;
    /** Their paused subscription; `null` when it is not, or its cause is not known. */
    readonly paused: {
        readonly reason: 'CUSTOMER_REQUEST' | 'COURTESY';
        readonly paymentMethod: 'CARD' | 'MANUAL';
        /** From when a free plan can be changed, as the server resolved it. */
        readonly planChangeFrom?: string | null;
    } | null;
}

/**
 * Reads the owner's subscription of one vertical for its plan cards.
 *
 * @param input.vertical - The vertical whose plans are shown
 * @returns `null` when they have none there or it could not be read
 */
export async function loadPlanChangeOwnerNotice({
    vertical
}: {
    readonly vertical: PricingSituationVertical;
}): Promise<PlanChangeOwnerNotice | null> {
    try {
        const mine = await billingSubscriptionApi.listMine({});
        if (!mine.ok) return null;
        const rows = mine.data.subscriptions.filter((item) => item.vertical === vertical);
        // An unfinished signup can sit first: the change applies to the ACTIVE one.
        const row = rows.find((item) => item.status === 'ACTIVE') ?? rows[0];
        if (!row) return null;
        const paused = rows.find((item) => item.status === 'PAUSED');
        return {
            subscriptionId: row.status === 'ACTIVE' ? row.id : null,
            promo: row.promo != null,
            checkoutOpen: row.succession?.checkoutOpen === true,
            paymentMethod: row.paymentMethod,
            liveCourtesyMonths: row.liveCourtesyMonths,
            paused: paused?.pause
                ? {
                      reason: paused.pause.reason,
                      paymentMethod: paused.paymentMethod,
                      planChangeFrom: paused.pause.planChangeFrom
                  }
                : null,
            courtesyMonths: totalCourtesyMonths({
                row,
                deferredCourtesies: mine.data.deferredCourtesies ?? []
            })
        };
    } catch {
        return null;
    }
}
