import { and, coveredPeriods, type DrizzleClient, desc, eq, isNull } from '@repo/db';
import { resolveAuthorizationTerms } from './resolve-authorization-terms.ts';

/** What the scheduled end of an agreement payer is computed from (HOS-3568). */
export interface AgreementServiceEndFacts {
    /** Start of the latest credited, unreleased period of the payer; null before its first credit. */
    readonly paidPeriodStart: Date | null;
    /** Months of the cycle agreed in the payer's version. */
    readonly everyMonths: number;
    /** Always null: an agreement grants no credit nor courtesy in V1. */
    readonly creditEndsAt: null;
    /** The version's method: it decides which calendar ends the period (`agreementPeriodEnd`). */
    readonly agreementPaymentMethod: 'CARD' | 'MANUAL';
}

/**
 * Reads when the paid service of an agreement ends: the terms of the version the payer is
 * anchored to and the payer's latest credited covered period, whether a card charge or a
 * registered installment credited it. A payer has no plan nor billing option to read.
 *
 * @param input.tx - The caller's transaction
 * @param input.payerSubscriptionId - The `ACUERDO` row
 * @returns The facts `computeS11ServiceEnd` consumes
 * @throws When the row is a child or its version terms are missing
 */
export async function readAgreementServiceEndFacts(input: {
    readonly tx: DrizzleClient;
    readonly payerSubscriptionId: string;
}): Promise<AgreementServiceEndFacts> {
    const { tx, payerSubscriptionId } = input;
    const terms = await resolveAuthorizationTerms({ subscriptionId: payerSubscriptionId, tx });
    const [period] = await tx
        .select({ periodStart: coveredPeriods.periodStart })
        .from(coveredPeriods)
        .where(
            and(
                eq(coveredPeriods.subscriptionId, payerSubscriptionId),
                isNull(coveredPeriods.releasedAt)
            )
        )
        .orderBy(desc(coveredPeriods.periodStart))
        .limit(1);
    return {
        paidPeriodStart: period?.periodStart ?? null,
        everyMonths: terms.cycleMonths,
        creditEndsAt: null,
        agreementPaymentMethod: terms.paymentMethod
    };
}
