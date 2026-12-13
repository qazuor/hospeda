/**
 * @file addon-purchase-settled.ts
 * @description One-way signal between two browser islands of the «Complementos» tab (HOS-2974).
 * Coming back from checkout, the purchase island polls the order until it settles while the
 * «Tus complementos activos» island reads the active list once, usually BEFORE the activation
 * lands. The purchase island announces the end of its wait here and the list island re-reads.
 * The last announcement is latched, because the list island hydrates `client:visible` and may
 * subscribe after the purchase island already finished.
 *
 * The announcement says WHICH instance the purchase island waited on and how the wait ended,
 * because the end of the wait is not the end of the activation: the poll budget (~30s) can run
 * out before the subscription turns ACTIVE (measured 33s on staging), so the list island keeps
 * re-reading until that instance is listed as ACTIVE.
 */

/** How the return wait ended. */
export type AddonPurchaseSettledOutcome = 'ACTIVE' | 'CLOSED' | 'TIMEOUT';

/** What the purchase island knows when it stops waiting. */
export interface AddonPurchaseSettledDetail {
    /** The purchased instance, or null when no read of the purchase ever arrived. */
    readonly instanceId: string | null;
    /** `CLOSED` never activates; `TIMEOUT` may still activate later. */
    readonly outcome: AddonPurchaseSettledOutcome;
}

/** Time between two re-reads of the list while the purchased add-on is not listed yet. */
export const SETTLED_REREAD_INTERVAL_MS = 3000;
/** Re-reads before the list gives up and says the add-on is still being confirmed. */
export const SETTLED_REREAD_MAX_ATTEMPTS = 20;

/** Window event name carrying the end of a return-from-checkout wait. */
export const ADDON_PURCHASE_SETTLED_EVENT = 'hospeda:addon-purchase-settled';

let latched: AddonPurchaseSettledDetail | null = null;

/**
 * Announces that the purchase the owner returned for stopped waiting (activated, closed or
 * out of poll budget). Latches the fact for islands that subscribe later.
 */
export function announceAddonPurchaseSettled(input: AddonPurchaseSettledDetail): void {
    latched = input;
    if (typeof window !== 'undefined')
        window.dispatchEvent(new CustomEvent(ADDON_PURCHASE_SETTLED_EVENT, { detail: input }));
}

/**
 * Runs `listener` when the return wait ends; at once when it already ended.
 *
 * @param input.listener - Called once per announcement
 * @returns Unsubscribe function
 */
export function onAddonPurchaseSettled(input: {
    readonly listener: (detail: AddonPurchaseSettledDetail) => void;
}): () => void {
    const { listener } = input;
    if (latched) listener(latched);
    const handler = (event: Event): void => {
        const detail = (event as CustomEvent<AddonPurchaseSettledDetail>).detail;
        if (detail) listener(detail);
    };
    window.addEventListener(ADDON_PURCHASE_SETTLED_EVENT, handler);
    return () => window.removeEventListener(ADDON_PURCHASE_SETTLED_EVENT, handler);
}

/** Test helper: clears the latch between tests. */
export function resetAddonPurchaseSettledForTests(): void {
    latched = null;
}
