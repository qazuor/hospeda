import {
    agreementResponseStates,
    agreements,
    agreementVersions,
    and,
    type DrizzleClient,
    eq,
    isNotNull,
    isNull
} from '@repo/db';
import { readUnconfirmedAgreementPayers } from './agreement-exit.ts';
import { isAgreementOfferExpired } from './agreement-response-window.ts';
import { readUnresolvedAgreementCreations } from './unresolved-agreement-creations.ts';

/** Why an agreement offer blocks a new, uncovered publication or trial start. */
export type AgreementPublicationBlock =
    | 'AGREEMENT_RESPONSE_REQUIRED'
    | 'AGREEMENT_RESPONSE_CLOSING';

/** Read the owner's unanswered offer under the caller's customer lock, across all verticals. */
export async function readAgreementPublicationBlock(input: {
    readonly tx: DrizzleClient;
    readonly userId: string;
    /** The request's instant: an expired offer stops blocking even if the job is late. */
    readonly now: Date;
}): Promise<AgreementPublicationBlock | null> {
    // Response-state initialization is independent: its absence must never grant publication.
    const [offer] = await input.tx
        .select({ id: agreements.id, versionId: agreementVersions.id })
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
    if (offer) {
        const { versionId } = offer;
        if (!(await isAgreementOfferExpired({ tx: input.tx, versionId, now: input.now })))
            return 'AGREEMENT_RESPONSE_REQUIRED';
        // Expired and not closed yet: only an authorization that may still charge keeps blocking.
        const payers = await readUnconfirmedAgreementPayers({
            tx: input.tx,
            agreementId: offer.id
        });
        if (payers.length > 0) return 'AGREEMENT_RESPONSE_CLOSING';
    }
    // An unfinished exit blocks whatever the agreement's status already says (AC-19.8): the
    // retry jobs open it by confirming the cancellation on the provider link. The payers that
    // keep it open are the ones the exit itself waits for, of every version of the agreement.
    const unfinished = await input.tx
        .selectDistinct({ agreementId: agreements.id })
        .from(agreementResponseStates)
        .innerJoin(
            agreementVersions,
            eq(agreementVersions.id, agreementResponseStates.agreementVersionId)
        )
        .innerJoin(agreements, eq(agreements.id, agreementVersions.agreementId))
        .where(
            and(
                eq(agreements.customerUserId, input.userId),
                isNotNull(agreementResponseStates.exitRequestedAt),
                isNull(agreementResponseStates.exitCompletedAt)
            )
        );
    for (const { agreementId } of unfinished) {
        const payers = await readUnconfirmedAgreementPayers({ tx: input.tx, agreementId });
        if (payers.length > 0) return 'AGREEMENT_RESPONSE_CLOSING';
    }
    // A staff withdrawal records no exit: its unresolved attempt blocks the same way.
    const unresolved = await readUnresolvedAgreementCreations({
        tx: input.tx,
        userId: input.userId
    });
    return unresolved.some((row) => row.agreementStatus === 'WITHDRAWN')
        ? 'AGREEMENT_RESPONSE_CLOSING'
        : null;
}
