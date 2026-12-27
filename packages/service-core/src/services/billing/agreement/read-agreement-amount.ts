import { agreementModel, agreementVersions, type DrizzleClient, eq, subscriptions } from '@repo/db';
import {
    type AgreementAmountPurpose,
    type AgreementAmountResult,
    type AgreementAmountVersion,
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
    const versions = await agreementModel.findVersions({ tx, agreementId: payer.agreementId });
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

/** What the retry of a decided decrease depends on, read from one agreement's versions. */
export interface AgreementAmountRetryFacts {
    readonly versionStatus: AgreementAmountVersion['status'];
    readonly versionAmountMinor: number;
    /** Amount of the version in force; `null` when the agreement has none. */
    readonly activeAmountMinor: number | null;
}

/**
 * Reads the version an amount decision names and the version in force of its agreement (HOS-3374).
 *
 * @param input.tx - The caller's transaction or connection
 * @param input.versionId - The version the decision names
 * @param input.lock - `share` holds the agreement and then its versions, in the global lock order,
 *   until the caller's transaction ends: no act can move them meanwhile
 * @returns The facts, or `null` when the version does not exist
 */
export async function readAgreementAmountRetryFacts(input: {
    readonly tx: DrizzleClient;
    readonly versionId: string;
    readonly lock?: 'share';
}): Promise<AgreementAmountRetryFacts | null> {
    const { tx, versionId, lock } = input;
    const agreementId = await agreementModel.findAgreementIdForVersion({ tx, versionId });
    if (!agreementId) return null;
    if (lock) await agreementModel.shareAgreement({ tx, agreementId });
    const versions = lock
        ? await agreementModel.shareVersions({ tx, agreementId })
        : await agreementModel.findVersions({ tx, agreementId });
    const version = versions.find((row) => row.id === versionId);
    if (!version) return null;
    return {
        versionStatus: version.status,
        versionAmountMinor: version.amountMinor,
        activeAmountMinor: versions.find((row) => row.status === 'ACTIVE')?.amountMinor ?? null
    };
}
