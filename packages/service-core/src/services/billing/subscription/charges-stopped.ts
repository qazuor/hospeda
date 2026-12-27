import type { AddonProviderCancellationResult } from '../addon/addon-provider-cancellation.js';
import type { CancelOurAuthorizationOutcome } from '../reconciliation/cancel-our-authorization.js';

/** Provider outcomes read back as `cancelled`; every other one may still charge. */
const CONFIRMED_OUTCOMES: readonly CancelOurAuthorizationOutcome[] = [
    'ALREADY_CANCELLED',
    'CONFIRMED'
];

/**
 * Whether the provider CONFIRMED that a cancelled subscription and its recurring add-ons cannot
 * charge again. It fails closed: a deferred, failed, unconfirmed or missing answer is `false`,
 * and so is a card subscription without a provider link, whose authorization cannot be read.
 *
 * @param input.cardPayer - Whether the subscription was charged by the provider.
 * @param input.principalOutcome - The provider's answer for the subscription, when it was reached.
 * @param input.addonTargets - Add-on authorizations that had to be cancelled.
 * @param input.addonCalls - What each add-on cancellation ended in.
 * @returns `true` only when every authorization was read as cancelled.
 */
export function resolveChargesStopped(input: {
    readonly cardPayer: boolean;
    readonly principalOutcome?: CancelOurAuthorizationOutcome;
    readonly addonTargets: number;
    readonly addonCalls: readonly AddonProviderCancellationResult['cancelCall'][];
}): boolean {
    const principalStopped =
        !input.cardPayer ||
        (input.principalOutcome !== undefined &&
            CONFIRMED_OUTCOMES.includes(input.principalOutcome));
    // `SENT` does not tell a confirmed add-on cancellation from an unconfirmed one.
    const addonsStopped =
        input.addonCalls.length === input.addonTargets &&
        input.addonCalls.every((call) => call === 'NOT_NEEDED');
    return principalStopped && addonsStopped;
}
