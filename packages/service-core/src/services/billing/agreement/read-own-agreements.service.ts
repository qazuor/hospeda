import { type DrizzleClient, getDb, readOwnAgreementRows } from '@repo/db';
import {
    type AgreementsMineResponse,
    AgreementsMineResponseSchema,
    ServiceErrorCode,
    type VerticalEnum
} from '@repo/schemas';
import { ServiceError } from '../../../types';
import { readCreationRejectionCause } from '../subscription/resolve-live-commitment';
import { evaluateAgreementAuthorize } from './evaluate-agreement-authorize';
import { readAgreementHowToPay } from './read-agreement-how-to-pay';
import { readAgreementOpenInstallment } from './read-agreement-open-installment';
import { readAgreementResponse } from './read-agreement-response.service';
import { readAgreementWelcome } from './read-agreement-welcome.service';
import { isCheckoutPending, maskPayerEmail } from './resolve-agreement-payer-reuse';

/**
 * Read the customer's agreed-plan cards without writes, locks or provider calls.
 * Current charged terms stay separate from an APPLYING decrease. Declared emails are masked
 * before entering the response; neither the raw rows nor the email are logged.
 */
export async function readOwnAgreements(input: {
    readonly userId: string;
    readonly now: Date;
    /** A read-only impersonation sees the state and no response controls. */
    readonly impersonated?: boolean;
    readonly tx?: DrizzleClient;
}): Promise<AgreementsMineResponse> {
    const tx = input.tx ?? getDb();
    const rows = await readOwnAgreementRows({ userId: input.userId, tx });
    const entries = [];
    for (const { agreement, version, payer } of rows.entries) {
        const key = payer
            ? (rows.keys.find(({ subjectId }) => subjectId === payer.id) ?? null)
            : null;
        const applying =
            agreement.status === 'ACTIVE' && version.paymentMethod === 'CARD'
                ? rows.pending.find(({ agreementId }) => agreementId === agreement.id)
                : null;
        let authorize = null;
        let response: Awaited<ReturnType<typeof readAgreementResponse>>;
        try {
            if (agreement.status === 'OFFERED' && version.paymentMethod === 'CARD') {
                const verdict = await evaluateAgreementAuthorize({
                    tx,
                    agreementId: agreement.id,
                    versionId: version.id
                });
                if (verdict.allowed) authorize = { allowed: true as const };
                else {
                    const { blocking: _, ...publicVerdict } = verdict;
                    authorize = publicVerdict;
                }
            }
            response = await readAgreementResponse({
                tx,
                agreementId: agreement.id,
                agreementStatus: agreement.status,
                version,
                now: input.now,
                impersonated: input.impersonated ?? false
            });
        } catch (error) {
            // An offer can close between the batched list and the dry run. Omit only that
            // stale entry; infrastructure failures and other domain refusals still propagate.
            if (
                error instanceof ServiceError &&
                (error.code === ServiceErrorCode.NOT_FOUND ||
                    (error.code === ServiceErrorCode.ALREADY_EXISTS &&
                        (error.reason === 'AGREEMENT_NOT_LIVE' ||
                            error.reason === 'AGREEMENT_VERSION_NOT_OFFERED')))
            )
                continue;
            throw error;
        }
        const openInstallment = await readAgreementOpenInstallment({ tx, payer });
        const content = {
            lines: rows.lines
                .filter(({ versionId }) => versionId === version.id)
                .map((line) => ({
                    vertical: line.vertical as VerticalEnum,
                    planName: line.planName,
                    complements: rows.complements
                        .filter(({ planVersionId }) => planVersionId === line.planVersionId)
                        .map(({ slug, name, quantity }) => ({ slug, name, quantity }))
                })),
            items: rows.items
                .filter(({ agreementVersionId }) => agreementVersionId === version.id)
                .map(({ text }) => text)
        };
        entries.push({
            agreementId: agreement.id,
            status: agreement.status,
            tradeName: agreement.tradeName,
            version: {
                versionId: version.id,
                paymentMethod: version.paymentMethod,
                amountMinor: version.amountMinor,
                currency: version.currency,
                cycle: version.cycle,
                ...content
            },
            pendingVersion: applying
                ? { amountMinor: applying.amountMinor, status: 'APPLYING' }
                : null,
            payer: payer
                ? {
                      subscriptionId: payer.id,
                      status: payer.status,
                      nextChargeAt: payer.nextChargeAt?.toISOString() ?? null,
                      graceEndsAt: payer.graceEndsAt?.toISOString() ?? null,
                      serviceEndsAt: payer.serviceEndsAt?.toISOString() ?? null,
                      declaredPayerEmailMasked:
                          payer.paymentMethod === 'CARD' && payer.declaredPayerEmail
                              ? maskPayerEmail(payer.declaredPayerEmail)
                              : null,
                      checkoutPending: isCheckoutPending({ payer, key, now: input.now }),
                      rejectionCause:
                          payer.paymentMethod === 'CARD' && payer.status === 'PENDING_AUTHORIZATION'
                              ? readCreationRejectionCause({ result: key?.result })
                              : null
                  }
                : null,
            authorize,
            ...response,
            welcome:
                agreement.status === 'ACTIVE'
                    ? await readAgreementWelcome({
                          tx,
                          userId: input.userId,
                          agreementId: agreement.id,
                          included: content,
                          payerStatus: payer?.status ?? null
                      })
                    : null,
            openInstallment,
            howToPay: openInstallment ? await readAgreementHowToPay({ tx }) : null
        });
    }
    return AgreementsMineResponseSchema.parse({ agreements: entries });
}
