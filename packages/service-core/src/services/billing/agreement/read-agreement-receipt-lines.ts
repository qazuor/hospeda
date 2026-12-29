import {
    agreementModel,
    agreementVersions,
    type DrizzleClient,
    eq,
    getDb,
    subscriptions
} from '@repo/db';
import {
    type BillingCycle,
    BillingCycleSchema,
    type ReceiptSnapshotAgreement
} from '@repo/schemas';
import { agreementVersionAt } from './agreement-amount-at.ts';

/** What a receipt says of the agreement it was paid for. */
export interface AgreementReceiptLines {
    readonly agreement: ReceiptSnapshotAgreement;
    readonly cycle: BillingCycle;
    readonly paymentMethod: 'CARD' | 'MANUAL';
}

/**
 * Reads what a receipt prints of one version of an agreement: its trade name and its lines, each
 * with the complements of its private plan. The only source of a receipt's lines, for both
 * methods and for the fallback read.
 *
 * @param input.tx - The caller's transaction; without it, the process connection
 * @param input.agreementVersionId - The version
 * @returns The lines with the version's cycle and method, or `null` when it does not exist
 */
export async function readAgreementReceiptLines(input: {
    readonly tx?: DrizzleClient;
    readonly agreementVersionId: string;
}): Promise<AgreementReceiptLines | null> {
    const tx = input.tx ?? getDb();
    const terms = await agreementModel.findVersionWithLines({
        versionId: input.agreementVersionId,
        tx
    });
    if (!terms) return null;
    const complements = await agreementModel.findComplements({
        planVersionIds: terms.lines.map((line) => line.planVersionId),
        tx
    });
    return {
        agreement: {
            tradeName: terms.agreement.tradeName,
            lines: terms.lines.map((line) => ({
                vertical: line.vertical,
                planName: line.planName,
                complements: complements
                    .filter((complement) => complement.planVersionId === line.planVersionId)
                    .map(({ slug, name, quantity }) => ({ slug, name, quantity }))
            }))
        },
        cycle: BillingCycleSchema.parse(terms.version.cycle),
        paymentMethod: terms.version.paymentMethod === 'CARD' ? 'CARD' : 'MANUAL'
    };
}

/**
 * The fallback of a receipt with no frozen lines (HOS-3411): those of the version in force when
 * its period started. The names are today's: only a snapshot freezes them.
 *
 * @param input.tx - The caller's transaction; without it, the process connection
 * @param input.payerSubscriptionId - The subscription the receipt was issued for
 * @param input.at - Start of the period the receipt covers, or its payment without one
 * @returns The lines, or `null` when it is not an agreement payer or no version covers the instant
 */
export async function readAgreementReceiptLinesAt(input: {
    readonly tx?: DrizzleClient;
    readonly payerSubscriptionId: string;
    readonly at: Date;
}): Promise<AgreementReceiptLines | null> {
    const tx = input.tx ?? getDb();
    const [payer] = await tx
        .select({
            createdAt: subscriptions.createdAt,
            agreementVersionId: agreementVersions.id,
            agreementId: agreementVersions.agreementId
        })
        .from(subscriptions)
        .innerJoin(agreementVersions, eq(agreementVersions.id, subscriptions.agreementVersionId))
        .where(eq(subscriptions.id, input.payerSubscriptionId))
        .limit(1);
    if (!payer) return null;
    const found = agreementVersionAt({
        versions: await agreementModel.findVersions({ tx, agreementId: payer.agreementId }),
        // Read as MANUAL for both methods: while a card decrease is being applied the AMOUNT is
        // uncertain, but the version in force, and so its lines, is still the previous one.
        payer: {
            paymentMethod: 'MANUAL',
            createdAt: payer.createdAt,
            agreementVersionId: payer.agreementVersionId
        },
        at: input.at,
        purpose: { kind: 'INSTALLMENT' }
    });
    if (found.kind === 'NOT_COMPARABLE') return null;
    return readAgreementReceiptLines({ tx, agreementVersionId: found.version.id });
}
