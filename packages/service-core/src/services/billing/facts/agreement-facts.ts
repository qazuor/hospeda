import { agreementVersionLines, type DrizzleClient, eq, type SelectSubscription } from '@repo/db';
import { type VerticalEnum, VerticalEnumSchema } from '@repo/schemas';

/** What the analytics facts of an agreement payer say about its lines (D23). */
export interface AgreementFactLines {
    /** The verticals of the version's lines, distinct, in no particular order. */
    readonly agreementVerticals: readonly VerticalEnum[];
    readonly lineCount: number;
}

/**
 * Whether a subscription row is a child of an agreement. A child emits no billing fact: its
 * payer emits one for the whole agreement. `payment_method = 'AGREEMENT'` is equivalent to
 * having a payer under `ck_subscription_agreement_child`.
 *
 * @param row - The subscription row, or its payment method alone
 * @returns `true` for an agreement child only (never for the payer)
 */
export function isAgreementChild(row: Pick<SelectSubscription, 'paymentMethod'>): boolean {
    return row.paymentMethod === 'AGREEMENT';
}

/**
 * Reads what an agreement payer's facts carry instead of a vertical, from the lines of the
 * version it is anchored to. The payer's writer calls it INSIDE its transaction and hands the
 * result to its post-commit, so a later version change cannot skew the fact. It never throws on
 * the data it finds: a payer without lines yields an empty answer that the catalog rejects at
 * emission, and the billing transaction goes on.
 *
 * @param input.tx - The writer's transaction
 * @param input.payer - The payer row
 * @returns The verticals of the lines and how many lines there are
 */
export async function readAgreementFactLines(input: {
    readonly tx: DrizzleClient;
    readonly payer: Pick<SelectSubscription, 'agreementVersionId'>;
}): Promise<AgreementFactLines> {
    const { tx, payer } = input;
    if (payer.agreementVersionId === null) return { agreementVerticals: [], lineCount: 0 };
    const lines = await tx
        .select({ vertical: agreementVersionLines.vertical })
        .from(agreementVersionLines)
        .where(eq(agreementVersionLines.agreementVersionId, payer.agreementVersionId));
    return {
        agreementVerticals: lines.flatMap(({ vertical }) => {
            const parsed = VerticalEnumSchema.safeParse(vertical);
            return parsed.success ? [parsed.data] : [];
        }),
        lineCount: lines.length
    };
}
