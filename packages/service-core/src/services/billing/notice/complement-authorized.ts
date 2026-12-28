import { getDb } from '@repo/db';
import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../../types';
import { applyA2Recurring, emitAddonCoverageAdded } from '../addon/addon-instance-a2';
import type { A5Ports } from '../addon/addon-instance-a5';
import type { BillingFactSink } from '../facts/billing-fact-sink';
import { type CoverageNotices, unwiredCoverageNotices } from '../payment/payment-ports';

/**
 * A2 of a recurring add-on whose authorization the provider reads as active. Only the funnel
 * (`activatePending`) calls it, after it dispatched the row by class.
 *
 * @param input.subscriptionId - The pending `COMPLEMENTO` row
 * @param input.now - The act's instant
 * @param input.nextChargeAt - The provider's next payment date from the authorizing read (HOS-2223)
 * @param ports - The add-on policy, required, and the after-commit sinks
 * @returns Whether this call activated the add-on
 */
export async function activateAuthorizedComplement(
    input: {
        readonly subscriptionId: string;
        readonly now: Date;
        readonly nextChargeAt?: Date | null;
    },
    ports: {
        readonly complements?: A5Ports;
        readonly coverageNotices?: CoverageNotices;
        readonly billingFacts?: BillingFactSink;
    }
): Promise<boolean> {
    const { complements } = ports;
    if (!complements)
        throw new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            'Addon policy ports are not registered'
        );
    const activated = await getDb().transaction((tx) =>
        applyA2Recurring(
            {
                tx,
                complementSubscriptionId: input.subscriptionId,
                now: input.now,
                nextChargeAt: input.nextChargeAt
            },
            complements
        )
    );
    if (activated.outcome !== 'ACTIVATED') return false;
    await emitAddonCoverageAdded({
        activated: [activated],
        coverageNotices: ports.coverageNotices ?? unwiredCoverageNotices,
        fact: {
            billingFacts: ports.billingFacts,
            listing: complements.listing,
            activatedAt: input.now
        }
    });
    return true;
}
