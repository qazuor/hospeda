import type { billingSubscriptionApi } from '@/lib/api/endpoints-protected';

/**
 * Takes back a queued plan change: asking for the option the subscription already holds makes the
 * server drop the queue and restore the amount (`REGRET`). The held option is read right before,
 * so a change that has just taken effect is answered `NO_CHANGE` and never reverted.
 *
 * @param input.api - The subscription client.
 * @param input.subscriptionId - The subscription with the queued change.
 * @param input.accountEmail - Payer email to send when the subscription declared none; the
 *   server requires the field and does not use it on this path.
 * @returns Whether the server confirmed that the change was dropped, and whether it was refused
 *   because its date has already arrived.
 */
export async function undoScheduledPlanChange({
    api,
    subscriptionId,
    accountEmail
}: {
    readonly api: Pick<typeof billingSubscriptionApi, 'read' | 'requestPlanChange'>;
    readonly subscriptionId: string;
    readonly accountEmail: string;
}): Promise<{ readonly undone: boolean; readonly tooLate?: true }> {
    try {
        const current = await api.read({ subscriptionId });
        if (!current.ok || current.data.status !== 'ACTIVE' || !current.data.billingOptionId)
            return { undone: false };
        const result = await api.requestPlanChange({
            subscriptionId,
            billingOptionId: current.data.billingOptionId,
            payerEmail: current.data.declaredPayerEmail || accountEmail
        });
        if (!result.ok && result.error.reason === 'SCHEDULED_CHANGE_DUE')
            return { undone: false, tooLate: true };
        return { undone: result.ok && result.data.outcome === 'REGRET' };
    } catch {
        return { undone: false };
    }
}
