/**
 * @file subscription-tabs.ts
 * @description Which tabs of Mi suscripción an account sees (HOS-2713).
 *
 * «Plan» is the base of the bar. «Complementos» needs billing presence (a subscription or an
 * active add-on) or a running free trial (HOS-3206). «Recibos» shows with billing presence OR when the account has receipts, so an
 * ex-subscriber keeps access to what it paid. The bar itself shows when at least one extra tab
 * applies; an account with neither sees no bar.
 */

import { billingSubscriptionApi } from '@/lib/api/endpoints-protected';

/** Which extra tabs render next to «Plan». */
export interface SubscriptionTabVisibility {
    readonly showAddons: boolean;
    readonly showReceipts: boolean;
}

/**
 * Decides the extra tabs.
 *
 * @param params.billingPresence - Whether the account has a subscription or an active add-on.
 * @param params.canOpenAddonStore - Billing presence or a running trial; only «Complementos».
 * @param params.hasReceipts - Whether the account has at least one receipt. A failed read is
 *   `false`, which never hides «Recibos» when billing presence is true.
 * @returns The flags for `SubscriptionTabs`.
 */
export function resolveSubscriptionTabVisibility({
    billingPresence,
    canOpenAddonStore = billingPresence,
    hasReceipts
}: {
    readonly billingPresence: boolean;
    readonly canOpenAddonStore?: boolean;
    readonly hasReceipts: boolean;
}): SubscriptionTabVisibility {
    return { showAddons: canOpenAddonStore, showReceipts: billingPresence || hasReceipts };
}

/**
 * Whether the account has at least one receipt, from the existing list read. Never throws: a
 * failed read answers `false`.
 *
 * @param params.cookieHeader - The visitor's raw `Cookie` header.
 */
export async function readHasReceipts({
    cookieHeader
}: {
    readonly cookieHeader: string | undefined;
}): Promise<boolean> {
    try {
        const read = await billingSubscriptionApi.listReceipts({ cookieHeader });
        return read.ok && read.data.receipts.length > 0;
    } catch {
        return false;
    }
}
