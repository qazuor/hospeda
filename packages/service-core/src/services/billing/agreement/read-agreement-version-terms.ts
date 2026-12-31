import { agreementModel, type DrizzleClient } from '@repo/db';
import { type AgreementVersionTerms, AgreementVersionTermsSchema } from '@repo/schemas';

/**
 * The stored terms of one version in the shape of a request body, so they compare with and copy
 * into a new one. Lines carry only their pair; items keep their display order.
 *
 * @throws When the version does not exist
 */
export async function readAgreementVersionTerms(input: {
    readonly tx: DrizzleClient;
    readonly versionId: string;
}): Promise<AgreementVersionTerms> {
    const stored = await agreementModel.findVersionWithLines(input);
    if (!stored) throw new Error('Agreement version does not exist');
    const { version, lines, items } = stored;
    return AgreementVersionTermsSchema.parse({
        paymentMethod: version.paymentMethod,
        amountMinor: version.amountMinor,
        cycle: version.cycle,
        graceDays: version.graceDays,
        lines: lines.map(({ vertical, planVersionId }) => ({ vertical, planVersionId })),
        items: items.map(({ text }) => text)
    });
}
