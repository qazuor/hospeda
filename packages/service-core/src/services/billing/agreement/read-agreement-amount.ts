import { agreementVersions, type DrizzleClient, eq, subscriptions } from '@repo/db';
import {
    type AgreementAmountPurpose,
    type AgreementAmountResult,
    agreementAmountAt
} from './agreement-amount-at.ts';

/**
 * Reads what an agreement payer owes for one purpose: its agreement's versions, resolved by
 * {@link agreementAmountAt}. The payer is read again by id because its own creation bounds the
 * first version of a card charge.
 *
 * @param input.tx - The caller's transaction or connection
 * @param input.payerSubscriptionId - The `ACUERDO` row
 * @param input.purpose - The live authorization, or one charge of a period
 * @returns The version's amount, or why no single amount can be compared
 */
export async function readAgreementAmount(input: {
    readonly tx: DrizzleClient;
    readonly payerSubscriptionId: string;
    readonly purpose: Exclude<AgreementAmountPurpose, { readonly kind: 'INSTALLMENT' }>;
}): Promise<AgreementAmountResult> {
    const { tx, payerSubscriptionId, purpose } = input;
    const [payer] = await tx
        .select({
            paymentMethod: subscriptions.paymentMethod,
            createdAt: subscriptions.createdAt,
            agreementVersionId: subscriptions.agreementVersionId,
            agreementId: agreementVersions.agreementId
        })
        .from(subscriptions)
        .innerJoin(agreementVersions, eq(agreementVersions.id, subscriptions.agreementVersionId))
        .where(eq(subscriptions.id, payerSubscriptionId));
    if (
        !payer?.agreementVersionId ||
        (payer.paymentMethod !== 'CARD' && payer.paymentMethod !== 'MANUAL')
    )
        return { kind: 'NOT_COMPARABLE', reason: 'NO_VERSION' };
    const versions = await tx
        .select()
        .from(agreementVersions)
        .where(eq(agreementVersions.agreementId, payer.agreementId));
    return agreementAmountAt({
        versions,
        payer: {
            paymentMethod: payer.paymentMethod,
            createdAt: payer.createdAt,
            agreementVersionId: payer.agreementVersionId
        },
        // Only a period is dated; the live authorization is resolved by version status.
        at: purpose.kind === 'PERIOD' ? purpose.chargeCreatedAt : payer.createdAt,
        purpose
    });
}

/**
 * Whether one version of an agreement is still being applied at the provider: the only state in
 * which the sweep may send its amount again (HOS-3579).
 *
 * @param input.tx - The caller's transaction or connection
 * @param input.versionId - The version an amount decision names
 */
export async function isAgreementVersionApplying(input: {
    readonly tx: DrizzleClient;
    readonly versionId: string;
}): Promise<boolean> {
    const [version] = await input.tx
        .select({ status: agreementVersions.status })
        .from(agreementVersions)
        .where(eq(agreementVersions.id, input.versionId));
    return version?.status === 'APPLYING';
}
