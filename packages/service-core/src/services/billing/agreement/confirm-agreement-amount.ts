import type { Clock } from '@repo/billing-verticals-contract';
import { createLogger } from '@repo/logger';
import {
    actStartInstant,
    assertFreshForAct,
    confirmAuthorizationMutation,
    type MutationAcknowledgement,
    type PaymentProvider,
    PaymentProviderError
} from '@repo/payments';

const logger = createLogger('agreement-amount-confirmation');

/** What the provider did with a new agreement amount. */
export type AgreementAmountConfirmation =
    /** A fresh read shows the new amount. */
    | { readonly outcome: 'CONFIRMED'; readonly nextChargeAt: Date | null }
    /** The provider refused it for good: it holds the old amount. */
    | { readonly outcome: 'REFUSED' }
    /** Anything else: it may hold either amount. */
    | { readonly outcome: 'UNKNOWN' };

/** A 400, 409 or 422 that is not transient: the only answer that proves nothing changed. */
function isDefinitiveRefusal(error: unknown): boolean {
    return error instanceof PaymentProviderError && error.code === 'REJECTED' && !error.transient;
}

/**
 * Sends a new amount to the payer's authorization and reads it back (AC-8.1, AC-8.13, AC-8.14).
 * Publishing a decrease and `apply` share it. It takes no lock and writes nothing, and it never
 * throws: an error it cannot read as a definitive refusal is an unknown outcome, so the version
 * stays to be settled.
 *
 * @param input.authorizationId - The payer's preapproval
 * @param input.payerSubscriptionId - The payer, which the read must name
 * @param input.amountMinor - The new amount, in centavos
 * @param ports - Provider and clock
 * @returns What the provider holds now
 */
export async function confirmAgreementAmount(
    input: {
        readonly authorizationId: string;
        readonly payerSubscriptionId: string;
        readonly amountMinor: number;
    },
    ports: { readonly provider: PaymentProvider; readonly clock: Clock }
): Promise<AgreementAmountConfirmation> {
    const { authorizationId, payerSubscriptionId, amountMinor } = input;
    const amount = { amountMinor, currency: 'ARS' as const };
    const act = { kind: 'decision' as const, startedAt: ports.clock.now() };
    const unknown = (error?: unknown): AgreementAmountConfirmation => {
        logger.warn(
            { err: error, subscriptionId: payerSubscriptionId },
            'Agreement amount change left with an unknown outcome'
        );
        return { outcome: 'UNKNOWN' };
    };
    let acknowledgement: MutationAcknowledgement;
    try {
        actStartInstant({ act });
        acknowledgement = await ports.provider.changeAmount({ authorizationId, amount });
    } catch (error) {
        return isDefinitiveRefusal(error) ? { outcome: 'REFUSED' } : unknown(error);
    }
    // A refusal of the READ says nothing about the change: from here nothing is definitive.
    try {
        const { outcome, read } = await confirmAuthorizationMutation({
            provider: ports.provider,
            acknowledgement,
            sent: { amount }
        });
        const { snapshot } = assertFreshForAct({ read, act });
        if (outcome !== 'applied' || snapshot.reference !== payerSubscriptionId) return unknown();
        return {
            outcome: 'CONFIRMED',
            nextChargeAt: snapshot.nextChargeAt ? new Date(snapshot.nextChargeAt) : null
        };
    } catch (error) {
        return unknown(error);
    }
}
