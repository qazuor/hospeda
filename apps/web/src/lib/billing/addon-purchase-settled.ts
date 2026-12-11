/**
 * @file addon-purchase-settled.ts
 * @description One-way signal between two browser islands of the «Complementos» tab (HOS-2974).
 * Coming back from checkout, the purchase island polls the order until it settles while the
 * «Tus complementos activos» island reads the active list once, usually BEFORE the activation
 * lands. The purchase island announces the end of its wait here and the list island re-reads.
 * The last announcement is latched, because the list island hydrates `client:visible` and may
 * subscribe after the purchase island already finished.
 */

/** Window event name carrying the end of a return-from-checkout wait. */
export const ADDON_PURCHASE_SETTLED_EVENT = 'hospeda:addon-purchase-settled';

let latched = false;

/**
 * Announces that the purchase the owner returned for stopped waiting (activated, closed or
 * out of poll budget). Latches the fact for islands that subscribe later.
 */
export function announceAddonPurchaseSettled(): void {
    latched = true;
    if (typeof window !== 'undefined')
        window.dispatchEvent(new Event(ADDON_PURCHASE_SETTLED_EVENT));
}

/**
 * Runs `listener` when the return wait ends; at once when it already ended.
 *
 * @param input.listener - Called once per announcement
 * @returns Unsubscribe function
 */
export function onAddonPurchaseSettled(input: { readonly listener: () => void }): () => void {
    const { listener } = input;
    if (latched) listener();
    window.addEventListener(ADDON_PURCHASE_SETTLED_EVENT, listener);
    return () => window.removeEventListener(ADDON_PURCHASE_SETTLED_EVENT, listener);
}

/** Test helper: clears the latch between tests. */
export function resetAddonPurchaseSettledForTests(): void {
    latched = false;
}
