import type { Clock } from '@repo/billing-verticals-contract';
import { createLogger } from '@repo/logger';
import { assertFreshForAct, type PaymentProvider } from '@repo/payments';

const logger = createLogger('agreement-provider-amount');

/** What the payer's preapproval holds now. */
export interface AgreementProviderAmount {
    readonly amountMinor: number;
    readonly nextChargeAt: Date | null;
}

/**
 * A fresh read of the payer's preapproval, taken before any transaction. It takes no lock and
 * writes nothing.
 *
 * @param input.authorizationId - The payer's preapproval
 * @param input.payerSubscriptionId - The payer, which the read must name
 * @param ports - Provider and clock
 * @returns The amount and next charge, or `null` when the read failed or proves nothing
 */
export async function readAgreementProviderAmount(
    input: { readonly authorizationId: string; readonly payerSubscriptionId: string },
    ports: { readonly provider: PaymentProvider; readonly clock: Clock }
): Promise<AgreementProviderAmount | null> {
    const { authorizationId, payerSubscriptionId } = input;
    const act = { kind: 'decision' as const, startedAt: ports.clock.now() };
    try {
        const read = await ports.provider.readAuthorization({ authorizationId });
        const { snapshot } = assertFreshForAct({ read, act });
        if (snapshot.reference !== payerSubscriptionId) return null;
        return {
            amountMinor: snapshot.amount.amountMinor,
            nextChargeAt: snapshot.nextChargeAt ? new Date(snapshot.nextChargeAt) : null
        };
    } catch (error) {
        // The provider's own message may quote the payer: only its class is logged.
        logger.warn(
            { subscriptionId: payerSubscriptionId, errorName: (error as Error)?.name },
            'Agreement preapproval could not be read'
        );
        return null;
    }
}
