/**
 * The single end-mode matrix of an agreement (HOS-3389, AC-8.8): which ways staff may end it,
 * given where the agreement and its payer are. Pure.
 *
 * @module services/billing/agreement/agreement-end-modes
 */
import type { SubscriptionStatus } from './payer-transition.ts';

/** `SCHEDULED` keeps the paid service (S11); `IMMEDIATE` ends it now (S52). */
export type AgreementEndMode = 'SCHEDULED' | 'IMMEDIATE';

/**
 * Resolves the allowed modes.
 *
 * @param input.agreementStatus - Only an `ACTIVE` agreement can be ended: an offer is withdrawn
 * @param input.payerStatus - The live payer's status; `null` without one
 * @returns The allowed modes; on `CANCEL_SCHEDULED`, `SCHEDULED` is idempotent
 */
export function resolveAgreementEndModes(input: {
    readonly agreementStatus: string;
    readonly payerStatus: SubscriptionStatus | null;
}): readonly AgreementEndMode[] {
    if (input.agreementStatus !== 'ACTIVE') return [];
    switch (input.payerStatus) {
        case 'ACTIVE':
        case 'CANCEL_SCHEDULED':
            return ['SCHEDULED', 'IMMEDIATE'];
        case 'GRACE_PERIOD':
        case 'SUSPENDED':
            return ['IMMEDIATE'];
        default:
            return [];
    }
}
