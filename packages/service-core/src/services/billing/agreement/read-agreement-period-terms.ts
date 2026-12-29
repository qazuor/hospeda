import { agreementVersions, type DrizzleClient, eq, getDb } from '@repo/db';
import { BILLING_CYCLE_MONTHS, BillingCycleSchema } from '@repo/schemas';

/** The terms a payer's period end is computed from when it has no billing option. */
export interface AgreementPeriodTerms {
    readonly paymentMethod: 'CARD' | 'MANUAL';
    readonly cycleMonths: number;
    readonly amountMinor: number;
    readonly currency: string;
}

/**
 * The shared read of a payer's cycle and amount when there is no `billing_option`
 * (AC-12.52): the terms of the version the payer is anchored to. Used by every
 * reader of a payer's period end (`receipt-snapshot.ts`, the `payment.credited`
 * translator) so a MANUAL payer always ends its period through the agreement
 * calendar, never `period_start` plus a number of UTC months.
 *
 * @param input.tx - The caller's transaction, or `undefined` for the shared pool
 * @param input.agreementVersionId - The payer's anchored version
 * @throws When the version is missing (the caller maps it to an undecided fact)
 */
export async function readAgreementPeriodTerms(input: {
    readonly tx?: DrizzleClient;
    readonly agreementVersionId: string;
}): Promise<AgreementPeriodTerms> {
    const db = input.tx ?? getDb();
    const [version] = await db
        .select()
        .from(agreementVersions)
        .where(eq(agreementVersions.id, input.agreementVersionId))
        .limit(1);
    if (!version) throw new Error('Agreement version missing');
    const cycle = BillingCycleSchema.parse(version.cycle);
    return {
        paymentMethod: version.paymentMethod === 'CARD' ? 'CARD' : 'MANUAL',
        cycleMonths: BILLING_CYCLE_MONTHS[cycle],
        amountMinor: version.amountMinor,
        currency: version.currency
    };
}
