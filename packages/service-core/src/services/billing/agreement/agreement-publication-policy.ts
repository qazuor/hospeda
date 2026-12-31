import {
    agreementResponseStates,
    agreements,
    agreementVersions,
    and,
    type DrizzleClient,
    eq,
    isNotNull,
    isNull,
    providerLinks,
    subscriptions
} from '@repo/db';

/** Why an agreement offer blocks a new, uncovered publication or trial start. */
export type AgreementPublicationBlock =
    | 'AGREEMENT_RESPONSE_REQUIRED'
    | 'AGREEMENT_RESPONSE_CLOSING';

/** Read the owner's unanswered offer under the caller's customer lock, across all verticals. */
export async function readAgreementPublicationBlock(input: {
    readonly tx: DrizzleClient;
    readonly userId: string;
}): Promise<AgreementPublicationBlock | null> {
    // Response-state initialization is independent: its absence must never grant publication.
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
    if (offer) return 'AGREEMENT_RESPONSE_REQUIRED';
    // An unfinished exit blocks whatever the agreement's status already says (AC-19.8): the
    // retry jobs open it by confirming the cancellation on the provider link.
    const [closing] = await input.tx
        .select({ id: agreements.id })
        .from(agreementResponseStates)
        .innerJoin(
            agreementVersions,
            eq(agreementVersions.id, agreementResponseStates.agreementVersionId)
        )
        .innerJoin(agreements, eq(agreements.id, agreementVersions.agreementId))
        .innerJoin(subscriptions, eq(subscriptions.agreementVersionId, agreementVersions.id))
        .innerJoin(providerLinks, eq(providerLinks.subscriptionId, subscriptions.id))
        .where(
            and(
                eq(agreements.customerUserId, input.userId),
                isNotNull(agreementResponseStates.exitRequestedAt),
                isNull(agreementResponseStates.exitCompletedAt),
                eq(subscriptions.class, 'ACUERDO'),
                isNull(providerLinks.cancelledSeenAt)
            )
        )
        .limit(1);
    return closing ? 'AGREEMENT_RESPONSE_CLOSING' : null;
}
