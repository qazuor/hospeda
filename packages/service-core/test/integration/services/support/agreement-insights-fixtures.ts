/** Rows the money readers need on top of a seeded agreement. Everything goes through `tx`. */
import {
    agreementVersionLines,
    agreementVersions,
    type DrizzleClient,
    eq,
    inArray,
    subscriptions
} from '@repo/db';

/** Dates the moment the children joined their agreement. */
export async function joinChildren(
    tx: DrizzleClient,
    childIds: readonly string[],
    at: Date
): Promise<void> {
    await tx
        .update(subscriptions)
        .set({ createdAt: at })
        .where(inArray(subscriptions.id, [...childIds]));
}

/** Lowers the price as the atomic MANUAL decrease does: new version, payer moved to it. */
export async function seedDecrease(
    tx: DrizzleClient,
    input: {
        readonly payerId: string;
        readonly versionId: string;
        readonly amountMinor: number;
        readonly activatedAt: Date;
    }
): Promise<string> {
    const [previous] = await tx
        .select()
        .from(agreementVersions)
        .where(eq(agreementVersions.id, input.versionId));
    if (!previous) throw new Error('agreement version missing');
    await tx
        .update(agreementVersions)
        .set({ status: 'SUPERSEDED', closedAt: input.activatedAt })
        .where(eq(agreementVersions.id, previous.id));
    const id = crypto.randomUUID();
    await tx.insert(agreementVersions).values({
        ...previous,
        id,
        versionNumber: previous.versionNumber + 1,
        amountMinor: input.amountMinor,
        changeKind: 'DECREASE',
        status: 'ACTIVE',
        createdAt: input.activatedAt,
        activatedAt: input.activatedAt,
        closedAt: null,
        updatedAt: input.activatedAt
    });
    const lines = await tx
        .select()
        .from(agreementVersionLines)
        .where(eq(agreementVersionLines.agreementVersionId, previous.id));
    await tx
        .insert(agreementVersionLines)
        .values(lines.map(({ id: _id, ...line }) => ({ ...line, agreementVersionId: id })));
    await tx
        .update(subscriptions)
        .set({ agreementVersionId: id })
        .where(eq(subscriptions.id, input.payerId));
    return id;
}
