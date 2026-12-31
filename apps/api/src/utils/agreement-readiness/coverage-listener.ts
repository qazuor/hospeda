import { reevaluateAgreementReadiness } from '@repo/service-core';
import { beforeCancelNotice } from '../../routes/billing-subscription/before-cancel-notice';
import { getClock } from '../clock';
import { getListingAccessPorts } from '../listing-access/ports';
import { apiLogger } from '../logger';
import { getPaymentProvider } from '../payment-provider';

let unsubscribe: (() => void) | undefined;
const inFlight = new Set<Promise<void>>();

/** Waits until all currently running readiness reevaluations finish. */
export async function drainAgreementReadiness(): Promise<void> {
    while (inFlight.size > 0) await Promise.allSettled([...inFlight]);
}

/**
 * Subscribes once to coverage changes and reevaluates the customer's unanswered agreement offers
 * after a title of theirs changed (HOS-4547). The registry emits after the billing commit, so the
 * check reads committed state. What has no coverage event (the signup freeze) waits for the
 * hourly job.
 *
 * @returns A closure that removes the listener.
 */
export function subscribeAgreementReadiness(): () => void {
    if (unsubscribe) return () => unsubscribe?.();
    unsubscribe = getListingAccessPorts().billing.onCoverageChanged((event) => {
        const work = (async () => {
            try {
                await reevaluateAgreementReadiness(
                    { customerUserId: event.userId },
                    { provider: getPaymentProvider(), clock: getClock().clock, beforeCancelNotice }
                );
            } catch (error) {
                apiLogger.error(
                    { error, userId: event.userId },
                    'Agreement readiness reevaluation failed'
                );
            }
        })();
        inFlight.add(work);
        void work.finally(() => inFlight.delete(work));
    });
    return () => {
        unsubscribe?.();
        unsubscribe = undefined;
    };
}
