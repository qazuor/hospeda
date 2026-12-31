/**
 * What the owner reads about their answer to one agreement version (HOS-4550, A8): where the offer
 * stands, what they already said and which titles of theirs hold it back. It writes nothing and
 * takes no lock: the clock is moved by the job and by the response acts, never by a read.
 *
 * @module services/billing/agreement/read-agreement-response.service
 */
import {
    agreementAdjustmentRequests,
    agreementModel,
    agreementResponseStates,
    and,
    asc,
    type DrizzleClient,
    eq,
    subscriptions
} from '@repo/db';
import type { AgreementsMineResponse } from '@repo/schemas';
import {
    isAgreementOfferExpired,
    readAgreementActivationBlock,
    readManualActivationBlockers
} from './agreement-response-window.ts';
import { classifyAgreementOfferBlockers } from './classify-agreement-offer-warnings.ts';
import { readLiveVersionPayer } from './read-offered-version.ts';

type Entry = AgreementsMineResponse['agreements'][number];

/** The response fields of one card. */
export type AgreementResponseRead = Pick<
    Entry,
    | 'responseState'
    | 'responseExpiresAt'
    | 'interestRecorded'
    | 'adjustmentRequests'
    | 'existingTitles'
    | 'canRespond'
    | 'installmentLapsed'
>;

/** Whether a payer was ever issued for this version, whatever became of it. */
export async function wasAgreementPayerIssued(input: {
    readonly tx: DrizzleClient;
    readonly versionId: string;
}): Promise<boolean> {
    const [payer] = await input.tx
        .select({ id: subscriptions.id })
        .from(subscriptions)
        .where(
            and(
                eq(subscriptions.agreementVersionId, input.versionId),
                eq(subscriptions.class, 'ACUERDO')
            )
        )
        .limit(1);
    return payer !== undefined;
}

/**
 * Reads the response state of one card.
 *
 * @param input - The agreement and the version the card shows, the clock and whether the session
 *   is a read-only impersonation
 * @returns The response fields; an `ACTIVE` agreement only keeps its history
 */
export async function readAgreementResponse(input: {
    readonly tx: DrizzleClient;
    readonly agreementId: string;
    readonly agreementStatus: string;
    readonly version: { readonly id: string; readonly paymentMethod: string };
    readonly now: Date;
    readonly impersonated: boolean;
}): Promise<AgreementResponseRead> {
    const { tx, version, now } = input;
    const versionId = version.id;
    const [state] = await tx
        .select()
        .from(agreementResponseStates)
        .where(eq(agreementResponseStates.agreementVersionId, versionId));
    const requests = await tx
        .select()
        .from(agreementAdjustmentRequests)
        .where(eq(agreementAdjustmentRequests.versionId, versionId))
        .orderBy(asc(agreementAdjustmentRequests.createdAt), asc(agreementAdjustmentRequests.id));
    const history = {
        interestRecorded: Boolean(state?.interestedAt),
        adjustmentRequests: requests.map((row) => ({
            requestId: row.requestId,
            message: row.message,
            createdAt: row.createdAt.toISOString()
        }))
    };
    const quiet = {
        ...history,
        responseExpiresAt: null,
        existingTitles: [],
        canRespond: false,
        installmentLapsed: false
    };
    if (input.agreementStatus === 'WITHDRAWN') return { ...quiet, responseState: 'CLOSING' };
    if (input.agreementStatus !== 'OFFERED') return { ...quiet, responseState: null };

    const terms = await agreementModel.findVersionWithLines({ tx, versionId });
    if (!terms) return { ...quiet, responseState: null };
    const expiresAt = state?.responseExpiresAt?.toISOString() ?? null;
    if (await isAgreementOfferExpired({ tx, versionId, now }))
        return { ...quiet, responseState: 'EXPIRED', responseExpiresAt: expiresAt };

    const manual = version.paymentMethod === 'MANUAL';
    const issued = manual && (await wasAgreementPayerIssued({ tx, versionId }));
    const installmentLapsed = issued && (await readLiveVersionPayer({ tx, versionId })) === null;
    const { blocked } = await readAgreementActivationBlock({ tx, terms });
    // A MANUAL offer that was never issued has nothing to pay yet, even if it is already free.
    const waiting = blocked || (manual && !issued);
    // The title blockers alone: the authorization verdict stops at its first reason.
    const { blocking } = blocked
        ? await readManualActivationBlockers({ tx, terms })
        : { blocking: [] };
    const { warnings } = await classifyAgreementOfferBlockers({
        db: tx,
        rows: blocking,
        lineVerticals: blocking.map(({ vertical }) => vertical)
    });
    return {
        ...history,
        responseState: waiting ? 'WAITING_FOR_TITLES' : 'READY',
        responseExpiresAt: waiting ? null : expiresAt,
        existingTitles: warnings.map(({ row, serviceEndsAt }) => ({
            vertical: row.vertical,
            kind: row.kind,
            status: row.status,
            serviceEndsAt
        })),
        canRespond: !input.impersonated,
        installmentLapsed
    };
}
