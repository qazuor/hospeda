import { creationSweepModel } from '@repo/db';
import { createLogger } from '@repo/logger';
import { PaymentProviderError } from '@repo/payments';
import {
    type CloseProviderCancelledAttemptPorts,
    closeProviderCancelledAttempt
} from '../../subscription/close-provider-cancelled-attempt.service.js';

const logger = createLogger('billing-provider-cancelled-attempts');

/**
 * Transient provider failures (throttle, 5xx, timeout) in a row after which the pass leaves the
 * rest for the next tick. Any other failure is that row's own and never stops the pass.
 */
const MAX_CONSECUTIVE_OUTAGES = 3;

/** What one pass of {@link closeProviderCancelledAttempts} did. */
export interface ProviderCancelledAttemptsSummary {
    readonly rowsRead: number;
    readonly closed: number;
    readonly stoppedOnBudget: boolean;
    /** The provider failed {@link MAX_CONSECUTIVE_OUTAGES} reads in a row: it is down. */
    readonly stoppedOnProvider: boolean;
    readonly failures: readonly { readonly subscriptionId: string; readonly message: string }[];
}

/**
 * Re-reads by id every pending card attempt that has a provider link and closes the ones the
 * provider already cancelled (S41, HOS-4525). Runs with the creations sweep, every five minutes,
 * over the same rows: an open window only, so S3 keeps the expired ones. A failed row is
 * reported and never stops the pass; it is read again on the next tick.
 *
 * @param input.pageSize - Keyset page size (default 100)
 * @param input.signal - The job's budget; the pass stops before the next row when it aborts
 * @param ports - Ports of S41
 * @returns The pass summary
 */
export async function closeProviderCancelledAttempts(
    input: { readonly pageSize?: number; readonly signal?: AbortSignal },
    ports: CloseProviderCancelledAttemptPorts
): Promise<ProviderCancelledAttemptsSummary> {
    const pageSize = input.pageSize ?? 100;
    const failures: { subscriptionId: string; message: string }[] = [];
    let rowsRead = 0;
    let closed = 0;
    let consecutiveOutages = 0;
    const summary = (stopped: 'BUDGET' | 'PROVIDER' | null) => ({
        rowsRead,
        closed,
        stoppedOnBudget: stopped === 'BUDGET',
        stoppedOnProvider: stopped === 'PROVIDER',
        failures
    });
    let afterSubscriptionId: string | undefined;
    for (;;) {
        const page = await creationSweepModel.listPendingCreationPage({
            now: ports.clock.now(),
            afterSubscriptionId,
            limit: pageSize
        });
        for (const { subscription, providerLink } of page) {
            if (input.signal?.aborted) return summary('BUDGET');
            // A8.23 wires agreement payers into this pass together with their dedicated notice.
            // Children are never independent attempts, even if a malformed row reaches here.
            if (
                !providerLink ||
                subscription.class !== 'PRINCIPAL' ||
                subscription.paymentMethod !== 'CARD'
            )
                continue;
            rowsRead++;
            try {
                const result = await closeProviderCancelledAttempt(
                    { subscriptionId: subscription.id },
                    ports
                );
                if (result.outcome === 'CLOSED') closed++;
                consecutiveOutages = 0;
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                failures.push({ subscriptionId: subscription.id, message });
                logger.error(
                    { subscriptionId: subscription.id, error: message },
                    'Pending attempt could not be checked against the provider'
                );
                const outage =
                    error instanceof PaymentProviderError && error.transient !== undefined;
                consecutiveOutages = outage ? consecutiveOutages + 1 : 0;
                if (consecutiveOutages === MAX_CONSECUTIVE_OUTAGES) return summary('PROVIDER');
            }
        }
        if (page.length < pageSize) return summary(null);
        afterSubscriptionId = page.at(-1)?.subscription.id;
    }
}
