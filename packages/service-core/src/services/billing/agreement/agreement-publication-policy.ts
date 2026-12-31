import { agreements, agreementVersions, and, type DrizzleClient, eq } from '@repo/db';

/** Read the owner's unanswered offer under the caller's customer lock, across all verticals. */
export async function readAgreementPublicationBlock(input: {
    readonly tx: DrizzleClient;
    readonly userId: string;
}): Promise<'AGREEMENT_RESPONSE_REQUIRED' | null> {
    // Response-state initialization is independent: its absence must never grant publication.
    // Offer expiry and durable closure will extend this single policy when their acts land.
    const [offer] = await input.tx
        .select({ id: agreements.id })
        .from(agreements)
        .innerJoin(agreementVersions, eq(agreementVersions.agreementId, agreements.id))
        .where(
            and(
                eq(agreements.customerUserId, input.userId),
                eq(agreements.status, 'OFFERED'),
                eq(agreementVersions.changeKind, 'INITIAL'),
                eq(agreementVersions.status, 'OFFERED')
            )
        )
        .limit(1);
    return offer ? 'AGREEMENT_RESPONSE_REQUIRED' : null;
}
