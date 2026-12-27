import type { AgreementAmountVersion } from './agreement-amount-at.ts';

/** What the sweep may do with the recorded amount of an agreement decrease. */
export type AgreementAmountRetry = 'SEND' | 'DIVERGENCE' | 'NOTHING';

/**
 * The single amount-retry rule of an agreement payer (AC-8.19, "After `FAILED`"). Sending again
 * completes a decrease in exactly one case: its version is still `APPLYING` and the provider
 * shows the old amount. Any other amount was put there by somebody else and is never overwritten;
 * a version that is no longer `APPLYING` was already settled by another act and is never sent.
 *
 * @param input.versionStatus - Status of the version the decision names
 * @param input.versionAmountMinor - Amount of that version
 * @param input.activeAmountMinor - Amount of the version in force; `null` when there is none
 * @param input.providerAmountMinor - Amount the provider shows now
 * @returns `NOTHING` when the provider already holds the amount it must hold
 */
export function decideAgreementAmountRetry(input: {
    readonly versionStatus: AgreementAmountVersion['status'];
    readonly versionAmountMinor: number;
    readonly activeAmountMinor: number | null;
    readonly providerAmountMinor: number;
}): AgreementAmountRetry {
    const applying = input.versionStatus === 'APPLYING';
    const due = applying ? input.versionAmountMinor : input.activeAmountMinor;
    if (input.providerAmountMinor === due) return 'NOTHING';
    return applying && input.providerAmountMinor === input.activeAmountMinor
        ? 'SEND'
        : 'DIVERGENCE';
}
