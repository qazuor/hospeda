import type { PendingSource } from '../pending-source';

/** Counts the signed-in user's subscriptions that require a payment action. */
export function createPlanPaymentOverdueSource(input: {
    readonly countOverduePlans: (input: { readonly userId: string }) => Promise<number>;
}): PendingSource {
    return {
        kind: 'plan_payment_overdue',
        severity: 'critical',
        href: '/mi-cuenta/suscripcion',
        appliesTo: () => true,
        count: async ({ actor }) => ({ count: await input.countOverduePlans({ userId: actor.id }) })
    };
}
