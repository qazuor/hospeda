/**
 * @file addons-page-access.ts
 * @description What the «Complementos» page shows an account, from what the server could read.
 * Pure: the page does the reads.
 *
 * @module lib/billing/addons-page-access
 */

/** What {@link resolveAddonsPageAccess} decides. */
export interface AddonsPageAccess {
    /** No plan (paid or granted) and no active add-on: the page only asks to pick a plan first. */
    readonly needsPlan: boolean;
    /** The sidebar entry to highlight. */
    readonly activeSection: 'complementos' | 'suscripcion';
}

/**
 * Decides whether the page asks for a plan instead of showing the store.
 *
 * Limit and locked-feature notices offer add-ons to owners who only have the free trial, and a
 * purchase needs a plan, so their link must land on an explanation and not bounce to the
 * dashboard. Billing presence is fail-closed (a failed read answers `false`), so it is never
 * enough to tell a paying owner to subscribe: that takes a successful read of no plan AND a
 * successful read of no active add-on. `null` means «unknown» and never asks for a plan.
 *
 * @param input.isPaymentReturn - The page is settling a Mercado Pago return.
 * @param input.billingPresence - Answer of `hasBillingPresence`.
 * @param input.hasPlan - A subscription or a permanent grant, or `null` when unknown.
 * @param input.hasActiveAddons - An active add-on or boost, or `null` when unknown.
 * @returns The page state.
 */
export function resolveAddonsPageAccess(input: {
    readonly isPaymentReturn: boolean;
    readonly billingPresence: boolean;
    readonly hasPlan: boolean | null;
    readonly hasActiveAddons: boolean | null;
}): AddonsPageAccess {
    const { isPaymentReturn, billingPresence, hasPlan, hasActiveAddons } = input;
    return {
        needsPlan:
            !isPaymentReturn && !billingPresence && hasPlan === false && hasActiveAddons === false,
        // Without billing presence the sidebar has no «Complementos» entry to highlight.
        activeSection: billingPresence ? 'complementos' : 'suscripcion'
    };
}
