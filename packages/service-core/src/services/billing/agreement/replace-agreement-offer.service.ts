import { agreementModel, type DrizzleClient, getDb } from '@repo/db';
import type { AgreementVersionTerms } from '@repo/schemas';
import type { Actor } from '../../../types';
import { closeDeclinedAttempts } from '../subscription/close-declined-attempts';
import { agreementPayerAuthorizing, agreementVersionNotOffered } from './agreement-errors.ts';
import { revokeAgreementLinks } from './agreement-link.service.ts';
import { openAgreementResponseWindow } from './agreement-response-window.ts';
import { type AgreementScopeLock, lockAgreementScope } from './agreement-scope-lock.ts';
import { assertAgreementOfferable, assertNoUnclosedAttempt } from './assert-agreement-offerable.ts';
import { readAgreementForVersionAct } from './assert-agreement-version-actor.ts';
import type { OfferedCardPayerClosurePorts } from './close-offered-card-payer.ts';
import { closeOfferedPayerInTx, prepareOfferedPayerClosure } from './close-offered-manual-payer.ts';
import { issueManualAgreementPayer } from './issue-manual-agreement-payer.ts';
import { lockCustomerRow } from './lock-customer-row.ts';
import { mapAgreementQueryError } from './map-agreement-query-error';
import { readLiveVersionPayer, readOfferedVersion } from './read-offered-version.ts';

/** A replaced offer is in force at once: the customer accepts it through a new link. */
export interface AgreementReplacementResult {
    readonly httpStatus: 201;
    readonly versionId: string;
    readonly changeKind: 'INITIAL';
    readonly applied: true;
    readonly status: 'OFFERED';
}

/** The act under way: whose offer, which version it replaces and with what. */
interface Replacement {
    readonly agreementId: string;
    readonly customerUserId: string;
    readonly versionId: string;
    readonly terms: AgreementVersionTerms;
    /** The caller named the offer: finding another one is "not offered", not "authorizing". */
    readonly named: boolean;
}

/** Locks the agreement, checks the offer is the one first read and validates the new terms. */
async function lockAndValidate(input: {
    readonly tx: DrizzleClient;
    readonly replacement: Replacement;
    readonly now: Date;
    readonly actor: Actor;
}): Promise<{
    readonly scopeLock: AgreementScopeLock;
    readonly versionNumber: number;
    readonly warned: boolean;
}> {
    const { tx, now } = input;
    const { agreementId, customerUserId, versionId, terms } = input.replacement;
    const scopeLock = await lockAgreementScope({ tx, agreementId });
    await readAgreementForVersionAct({ db: tx, actor: input.actor, agreementId, terms });
    const { offered, versions } = await readOfferedVersion({ tx, agreementId });
    // The decision that counts: nothing moves this offer while the agreement is locked.
    if (offered?.id !== versionId)
        throw input.replacement.named ? agreementVersionNotOffered() : agreementPayerAuthorizing();
    const { warnings } = await assertAgreementOfferable({
        tx,
        customerUserId,
        terms,
        now,
        replacing: { agreementId, versionId }
    });
    return {
        scopeLock,
        warned: warnings.length > 0,
        versionNumber: Math.max(...versions.map((version) => version.versionNumber)) + 1
    };
}

/**
 * Replaces the pending offer of an `OFFERED` agreement with new terms (HOS-3391, AC-8.4, AC-8.6,
 * AC-8.15): the old version becomes `WITHDRAWN` (AV6), its links are revoked and the new one is
 * `OFFERED` with `change_kind = 'INITIAL'`, in one transaction, so the customer is never without an
 * offer (D50). Trade name and internal notes stay.
 *
 * The new terms are validated before the provider is asked anything, and again in the writing
 * transaction. The pending payer and its children close before the new rows, so the two never live
 * together; a preapproval is cancelled after the commit, never while a lock is held. The payment
 * method may change either way (D35): a MANUAL result issues its payer, children and first
 * installment in the same act (D28), unless titles are still to settle (D52).
 *
 * @param input.actor - The staff member; needs `BILLING_MANAGE_AGREEMENTS` and is never the customer
 * @param input.agreementId - The agreement
 * @param input.terms - The terms of the new offer
 * @param input.replacingVersionId - When given, only that offer is replaced
 * @param ports - Provider, clock and the after-commit sinks of the closure
 * @returns The new offered version
 * @throws {ServiceError} 403, 404; any refusal of the offer; 409 `AGREEMENT_VERSION_NOT_OFFERED`,
 *   `AGREEMENT_PAYER_AUTHORIZING`, `PREVIOUS_ATTEMPT_IN_PROGRESS` or, towards MANUAL,
 *   `PREVIOUS_ATTEMPT_CLOSING`. Nothing is written
 */
export async function replaceAgreementOffer(
    input: {
        readonly actor: Actor;
        readonly agreementId: string;
        readonly terms: AgreementVersionTerms;
        readonly replacingVersionId?: string;
    },
    ports: OfferedCardPayerClosurePorts
): Promise<AgreementReplacementResult> {
    const { actor, agreementId } = input;
    const db = getDb();
    const { agreement, terms } = await readAgreementForVersionAct({ ...input, db });
    const { offered } = await readOfferedVersion({ tx: db, agreementId });
    const named = input.replacingVersionId;
    if (!offered || (named && offered.id !== named)) throw agreementVersionNotOffered();
    const replacement: Replacement = {
        agreementId,
        customerUserId: agreement.customerUserId,
        versionId: offered.id,
        terms,
        named: Boolean(named)
    };
    // Refusals come before the provider hears anything (AC-8.15).
    await db
        .transaction(async (tx) => {
            await lockAndValidate({ tx, replacement, now: ports.clock.now(), actor });
        })
        .catch((error: unknown) => mapAgreementQueryError(error));
    const payer = await readLiveVersionPayer({ tx: db, versionId: offered.id });
    // Before anything else reaches the provider: a payment in flight wins and refuses the act.
    const plan = payer ? await prepareOfferedPayerClosure({ payer, actor }, ports) : null;
    const manual = terms.paymentMethod === 'MANUAL';
    const userId = agreement.customerUserId;
    const verticals = terms.lines.map(({ vertical }) => vertical);
    // As the MANUAL offer does: declined card attempts close first, outside the transaction.
    const confirmedDeclinedIds = manual
        ? await closeDeclinedAttempts({ userId, verticals }, ports)
        : [];
    const written = await db
        .transaction(async (tx) => {
            // A MANUAL replacement creates children here: the customer's row comes first.
            if (manual) await lockCustomerRow({ tx, userId });
            const now = ports.clock.now();
            const { scopeLock, versionNumber, warned } = await lockAndValidate({
                tx,
                replacement,
                actor,
                now
            });
            // With titles still to settle, a MANUAL offer waits: no family, no installment (D52).
            const issues = manual && !warned;
            // A payer the unlocked read did not see: the customer is at the checkout right now.
            if (!plan && (await readLiveVersionPayer({ tx, versionId: offered.id })))
                throw agreementPayerAuthorizing();
            if (issues)
                await assertNoUnclosedAttempt({ tx, userId, verticals, confirmedDeclinedIds });
            // The old payer and children close before the new rows: the one-per-vertical index.
            const closure = plan
                ? await closeOfferedPayerInTx({ tx, scopeLock, plan, actor, now }, ports)
                : null;
            const withdrawn = await agreementModel.transitionVersion({
                tx,
                versionId: offered.id,
                from: 'OFFERED',
                to: 'WITHDRAWN',
                now
            });
            if (!withdrawn) throw agreementPayerAuthorizing();
            await revokeAgreementLinks({
                tx,
                versionId: offered.id,
                reason: 'VERSION_CLOSED',
                now
            });
            const { versionId } = await agreementModel.insertVersion({
                tx,
                agreementId,
                versionNumber,
                changeKind: 'INITIAL',
                status: 'OFFERED',
                createdBy: actor.id,
                now,
                terms
            });
            if (issues)
                await issueManualAgreementPayer({
                    tx,
                    agreement: { id: agreementId, customerUserId: userId },
                    version: { id: versionId },
                    lines: terms.lines,
                    now
                });
            await openAgreementResponseWindow({ tx, versionId, now });
            return { versionId, closure };
        })
        .catch((error: unknown) => mapAgreementQueryError(error));
    await written.closure?.afterCommit();
    return {
        httpStatus: 201,
        versionId: written.versionId,
        changeKind: 'INITIAL',
        applied: true,
        status: 'OFFERED'
    };
}
