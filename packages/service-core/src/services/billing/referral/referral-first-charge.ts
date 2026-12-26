import type { SelectReferral } from '@repo/db';
import { and, coveredPeriods, eq, isNotNull, or, subscriptions } from '@repo/db';
import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../../types';

/**
 * The referee's first charge as one value (HOS-2211, D33): a provider payment,
 * or the first registered installment of a MANUAL agreement payer.
 */
export interface ReferralFirstCharge {
    readonly source: 'PAYMENT' | 'MANUAL_PAYMENT';
    readonly id: string;
}

/** The two `referral` columns a first charge is stored in; at most one has a value. */
export type ReferralFirstChargeColumns = Pick<
    SelectReferral,
    'firstChargePaymentId' | 'firstChargeManualPaymentId'
>;

/**
 * Reads the first charge out of its two columns.
 *
 * @param columns - A `referral` row, or just its two first-charge columns
 * @returns The first charge, or `null` when none was recorded
 * @throws ServiceError `REFERRAL_FIRST_CHARGE_AMBIGUOUS` when both columns have a
 * value, which `ck_referral_first_charge_one_source` forbids
 */
export function readReferralFirstCharge(
    columns: ReferralFirstChargeColumns
): ReferralFirstCharge | null {
    const { firstChargePaymentId, firstChargeManualPaymentId } = columns;
    if (firstChargePaymentId && firstChargeManualPaymentId)
        throw new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            'Referral has two first charges',
            undefined,
            'REFERRAL_FIRST_CHARGE_AMBIGUOUS'
        );
    if (firstChargePaymentId) return { source: 'PAYMENT', id: firstChargePaymentId };
    if (firstChargeManualPaymentId)
        return { source: 'MANUAL_PAYMENT', id: firstChargeManualPaymentId };
    return null;
}

/**
 * The columns that store a first charge. Always both, so writing one source
 * clears the other.
 *
 * @param firstCharge - The first charge, or `null` for none
 */
export function toReferralFirstChargeColumns(
    firstCharge: ReferralFirstCharge | null
): ReferralFirstChargeColumns {
    return {
        firstChargePaymentId: firstCharge?.source === 'PAYMENT' ? firstCharge.id : null,
        firstChargeManualPaymentId: firstCharge?.source === 'MANUAL_PAYMENT' ? firstCharge.id : null
    };
}

/** Whether both name the same charge: ids of different sources never match. */
export function isSameReferralFirstCharge(input: {
    readonly recorded: ReferralFirstCharge | null;
    readonly charge: ReferralFirstCharge;
}): boolean {
    return input.recorded?.source === input.charge.source && input.recorded.id === input.charge.id;
}

/**
 * Which covered periods count for the referral program: one backed by a provider
 * payment, or one backed by a manual payment of an agreement payer (`ACUERDO`).
 * A manual payment of an ordinary subscription (a Partner paying by transfer)
 * stays invisible to the program.
 *
 * For a query that reads `covered_period` joined to its `subscription`.
 */
export function countsForReferral() {
    return or(
        isNotNull(coveredPeriods.paymentId),
        and(isNotNull(coveredPeriods.manualPaymentId), eq(subscriptions.class, 'ACUERDO'))
    );
}
