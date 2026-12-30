import {
    and,
    coveredPeriods,
    type DrizzleClient,
    eq,
    isNull,
    type SelectSubscription
} from '@repo/db';
import { ServiceErrorCode, type VerticalValue } from '@repo/schemas';
import { ServiceError } from '../../../types';
import { extractPostgresErrorCause } from '../../../utils/postgres-error-cause';
import type { ManualPaymentPeriod } from '../subscription/manual-payment-reimputation';
import { agreementPeriodEnd } from './manual-agreement-calendar.ts';
import { propagatePayerTransition } from './propagate-payer-transition.ts';
import { readAgreementPeriodTerms } from './read-agreement-period-terms.ts';

/**
 * The MP4 branch of an agreement payer (HOS-2211, D28): what MP4 does differently when the late
 * installment is the payer's. MP4 calls it inside its own transaction, holding the agreement, its
 * versions, the payer and the installment.
 */

const COVERAGE_INDEX = 'uq_covered_period_open_subscription_period';

/**
 * The period of a late payment of an agreement: it ALWAYS starts at the registration instant, and
 * the next installment follows the calendar from it (AC-12.51). There is no way back to the
 * installment's own period.
 *
 * @param input.tx - MP4's transaction
 * @param input.payer - The suspended `ACUERDO` payer
 * @param input.originalPeriodStart - The start of the declared-unpaid installment
 * @param input.now - The registration instant
 * @returns The re-dated period
 */
export async function planLateAgreementRegistration(input: {
    readonly tx: DrizzleClient;
    readonly payer: Pick<SelectSubscription, 'agreementVersionId'>;
    readonly originalPeriodStart: Date;
    readonly now: Date;
}): Promise<ManualPaymentPeriod> {
    const { tx, payer, originalPeriodStart, now } = input;
    if (!payer.agreementVersionId) throw new Error('Agreement payer has no version');
    const { cycleMonths } = await readAgreementPeriodTerms({
        tx,
        agreementVersionId: payer.agreementVersionId
    });
    const { periodEnd } = agreementPeriodEnd({
        paymentMethod: 'MANUAL',
        cycleMonths,
        periodStart: now
    });
    return { periodStart: now, reimputedFrom: originalPeriodStart, nextChargeAt: periodEnd };
}

/**
 * The period a late payment of an agreement would cover, for its preview: the same choice and the
 * same conflict as the registration, without claiming anything.
 *
 * @param input.tx - A read transaction
 * @param input.payer - The suspended `ACUERDO` payer
 * @param input.originalPeriodStart - The start of the declared-unpaid installment
 * @param input.now - The preview instant
 * @returns The period the registration would cover
 * @throws ServiceError 409 `MANUAL_PAYMENT_COVERAGE_CONFLICT`
 */
export async function previewLateAgreementPeriod(input: {
    readonly tx: DrizzleClient;
    readonly payer: Pick<SelectSubscription, 'id' | 'agreementVersionId'>;
    readonly originalPeriodStart: Date;
    readonly now: Date;
}): Promise<ManualPaymentPeriod> {
    const period = await planLateAgreementRegistration(input);
    const [covered] = await input.tx
        .select({ id: coveredPeriods.id })
        .from(coveredPeriods)
        .where(
            and(
                eq(coveredPeriods.subscriptionId, input.payer.id),
                eq(coveredPeriods.periodStart, period.periodStart),
                isNull(coveredPeriods.releasedAt)
            )
        )
        .limit(1);
    if (covered) coverageConflict();
    return period;
}

function coverageConflict(): never {
    throw new ServiceError(
        ServiceErrorCode.ALREADY_EXISTS,
        'MANUAL_PAYMENT_COVERAGE_CONFLICT',
        undefined,
        'MANUAL_PAYMENT_COVERAGE_CONFLICT'
    );
}

/**
 * Claims the re-dated period. A period already covered with the same start is refused: an
 * agreement has no fallback period.
 *
 * @param input.tx - MP4's transaction
 * @param input.payer - The suspended `ACUERDO` payer
 * @param input.manualPaymentId - The installment being registered
 * @param input.originalPeriodStart - The start of that installment
 * @param input.now - The registration instant
 * @returns The covered period
 * @throws ServiceError 409 `MANUAL_PAYMENT_COVERAGE_CONFLICT`
 */
export async function claimLateAgreementPeriod(input: {
    readonly tx: DrizzleClient;
    readonly payer: Pick<SelectSubscription, 'id' | 'agreementVersionId'>;
    readonly manualPaymentId: string;
    readonly originalPeriodStart: Date;
    readonly now: Date;
}): Promise<ManualPaymentPeriod> {
    const period = await planLateAgreementRegistration(input);
    try {
        await input.tx.transaction(async (savepoint) => {
            await savepoint.insert(coveredPeriods).values({
                subscriptionId: input.payer.id,
                manualPaymentId: input.manualPaymentId,
                periodStart: period.periodStart,
                creditedAt: input.now
            });
        });
    } catch (error) {
        const cause = extractPostgresErrorCause(error);
        if (cause?.code !== '23505' || cause.constraint !== COVERAGE_INDEX) throw error;
        coverageConflict();
    }
    return period;
}

/**
 * Brings the children back with their payer (S47). Call it after the payer was written `ACTIVE`,
 * in the same transaction.
 *
 * @param input.tx - MP4's transaction
 * @param input.payerSubscriptionId - The `ACUERDO` payer
 * @param input.now - The registration instant
 * @returns The verticals whose coverage changed, one notice each after the commit
 */
export async function reactivateLateAgreementChildren(input: {
    readonly tx: DrizzleClient;
    readonly payerSubscriptionId: string;
    readonly now: Date;
}): Promise<readonly VerticalValue[]> {
    const { changedVerticals } = await propagatePayerTransition({
        tx: input.tx,
        payerSubscriptionId: input.payerSubscriptionId,
        payerPreviousStatus: 'SUSPENDED',
        transition: { kind: 'REACTIVATED', target: 'ACTIVE', serviceEndsAt: null },
        now: input.now,
        onMismatch: 'MARK'
    });
    return changedVerticals;
}
