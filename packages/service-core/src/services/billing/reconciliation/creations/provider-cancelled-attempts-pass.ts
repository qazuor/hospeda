import { creationSweepModel } from '@repo/db';
import { createLogger } from '@repo/logger';
import {
    type CloseProviderCancelledAttemptPorts,
    closeProviderCancelledAttempt
} from '../../subscription/close-provider-cancelled-attempt.service.js';

const logger = createLogger('billing-provider-cancelled-attempts');

/** What one pass of {@link closeProviderCancelledAttempts} did. */
export interface ProviderCancelledAttemptsSummary {
    readonly rowsRead: number;
    readonly closed: number;
    readonly stoppedOnBudget: boolean;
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
    let afterSubscriptionId: string | undefined;
    for (;;) {
        const page = await creationSweepModel.listPendingCreationPage({
            now: ports.clock.now(),
            afterSubscriptionId,
            limit: pageSize
        });
        for (const { subscription, providerLink } of page) {
            if (input.signal?.aborted) return { rowsRead, closed, stoppedOnBudget: true, failures };
            if (!providerLink) continue;
            rowsRead++;
            try {
                const result = await closeProviderCancelledAttempt(
                    { subscriptionId: subscription.id },
                    ports
                );
                if (result.outcome === 'CLOSED') closed++;
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                failures.push({ subscriptionId: subscription.id, message });
                logger.error(
                    { subscriptionId: subscription.id, error: message },
                    'Pending attempt could not be checked against the provider'
                );
            }
        }
        if (page.length < pageSize) return { rowsRead, closed, stoppedOnBudget: false, failures };
        afterSubscriptionId = page.at(-1)?.subscription.id;
    }
}
