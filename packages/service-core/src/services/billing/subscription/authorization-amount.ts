import type { SelectSubscription } from '@repo/db';
import type { AnchoredBillingOption } from '../read-anchored-billing-option.js';
import { createCutExpectedAmountPolicy } from '../reconciliation/sweep/comparisons/expected-amount.js';

/**
 * HOS-3104: the amount S1 asks the provider to authorize for a pending row.
 *
 * It is the expected-amount policy's `AUTHORIZATION` figure, the one the
 * reconciliation sweep compares the preapproval against: the anchored list
 * amount with the promos live on the row composed in (a code typed at checkout,
 * the referee discount, one carried from an abandoned attempt). Without promos
 * it equals the list amount, so every caller (the checkout, its retry after a
 * rejected creation, the creations sweep, a succession) sends what it sent
 * before. A row the policy cannot price (not `PRINCIPAL`), or one it prices in
 * another currency than the anchored option, keeps the list amount.
 *
 * @param input.subscription - The pending row being authorized
 * @param input.option - Its anchored billing option
 * @returns The amount to send
 */
export async function resolveAuthorizationAmount(input: {
    readonly subscription: SelectSubscription;
    readonly option: AnchoredBillingOption;
}): Promise<{ readonly amountMinor: number; readonly currency: string }> {
    const expected = await createCutExpectedAmountPolicy().expectedAmount({
        subscription: input.subscription,
        purpose: { kind: 'AUTHORIZATION' }
    });
    if (expected.kind === 'COMPARABLE' && expected.currency === input.option.currency)
        return { amountMinor: expected.amountMinor, currency: expected.currency };
    return { amountMinor: input.option.amount, currency: input.option.currency };
}
