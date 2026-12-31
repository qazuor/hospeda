import { type AgreementEndReason, agreementModel, type DrizzleClient, getDb } from '@repo/db';
import type { Actor } from '../../../types';
import { agreementPayerAuthorizing, agreementVersionNotOffered } from './agreement-errors.ts';
import { revokeAgreementLinks } from './agreement-link.service.ts';
import { type AgreementScopeLock, lockAgreementScope } from './agreement-scope-lock.ts';
import {
    assertAgreementStaffAccess,
    assertNotOwnAgreement
} from './assert-agreement-staff-access.ts';
import type {
    OfferedCardPayerClosure,
    OfferedCardPayerClosurePorts
} from './close-offered-card-payer.ts';
import {
    closeOfferedPayerInTx,
    type OfferedPayerClosurePlan,
    prepareOfferedPayerClosure
} from './close-offered-manual-payer.ts';
import type { OfferClosureActor } from './offer-closure-actor.ts';
import { readLiveVersionPayer, readOfferedVersion } from './read-offered-version.ts';

/**
 * The closing writes of an offer, shared by staff withdrawal, the owner's "continue without" and
 * expiry: the pending payer is closed, the version and the agreement become `WITHDRAWN` with the
 * given reason and the links are revoked. It never calls the provider.
 *
 * @returns The payer closure whose `afterCommit` the caller runs, or `null` without a payer
 * @throws {ServiceError} 409 `AGREEMENT_PAYER_AUTHORIZING` when anything changed: the caller must
 *   let the transaction roll back
 */
export async function closeOfferedAgreementInTx(
    input: {
        readonly tx: DrizzleClient;
        readonly scopeLock: AgreementScopeLock;
        readonly versionId: string;
        /** The pending payer to close and who closes it; `null` without a payer. */
        readonly closing: {
            readonly plan: OfferedPayerClosurePlan;
            readonly actor: OfferClosureActor;
        } | null;
        readonly endReason: AgreementEndReason;
        readonly now: Date;
    },
    ports: OfferedCardPayerClosurePorts
): Promise<OfferedCardPayerClosure | null> {
    const { tx, scopeLock, versionId, closing, endReason, now } = input;
    // A payer the unlocked read did not see: the customer is at the checkout right now.
    if (!closing && (await readLiveVersionPayer({ tx, versionId })))
        throw agreementPayerAuthorizing();
    const closed = closing
        ? await closeOfferedPayerInTx({ tx, scopeLock, ...closing, now }, ports)
        : null;
    const versionWritten = await agreementModel.transitionVersion({
        tx,
        versionId,
        from: 'OFFERED',
        to: 'WITHDRAWN',
        now
    });
    const agreementWritten = await agreementModel.transitionAgreement({
        tx,
        agreementId: scopeLock.agreementId,
        from: 'OFFERED',
        to: 'WITHDRAWN',
        endReason,
        now
    });
    // Zero rows abort the whole act: never an abandoned payer under a live offer.
    if (!versionWritten || !agreementWritten) throw agreementPayerAuthorizing();
    await revokeAgreementLinks({ tx, versionId, reason: 'VERSION_CLOSED', now });
    return closed;
}

/** The unlocked half: who is asked to close what, read before any lock is taken. */
async function prepareWithdrawal(
    input: { readonly actor: Actor; readonly agreementId: string },
    ports: OfferedCardPayerClosurePorts
): Promise<{ readonly versionId: string; readonly plan: OfferedPayerClosurePlan | null }> {
    const { actor, agreementId } = input;
    const tx = getDb();
    const { customerUserId, offered } = await readOfferedVersion({ tx, agreementId });
    assertNotOwnAgreement({ actor, customerUserId });
    if (!offered) throw agreementVersionNotOffered();
    const payer = await readLiveVersionPayer({ tx, versionId: offered.id });
    return {
        versionId: offered.id,
        plan: payer ? await prepareOfferedPayerClosure({ payer, actor }, ports) : null
    };
}

/**
 * Staff withdraws an offer nobody accepted (HOS-3385, AC-8.5, AC-8.6): the offered version and
 * the agreement become `WITHDRAWN`, its links are revoked (`VERSION_CLOSED`) and a pending payer
 * is abandoned with its children, drifted ones forced (AC-6.13); a MANUAL one also closes its open
 * installment and never reaches the provider (AC-12.32). It sends no mail of its own. An agreement that was ever active is never touched.
 *
 * The provider is read before the transaction and told to cancel after its commit, never while a
 * lock is held. The transaction locks the agreement, its versions, the payer, the children and the
 * links, and writes only what the unlocked reads saw: whatever changed meanwhile, an activation or
 * a checkout among them, refuses the whole act.
 *
 * @param input.actor - The staff member; needs `BILLING_MANAGE_AGREEMENTS` and is never the customer
 * @param input.agreementId - The agreement
 * @param ports - Provider, clock and the after-commit sinks of the closure
 * @returns The withdrawn agreement and version
 * @throws {ServiceError} 403 without the permission or on the actor's own agreement; 404 for an
 *   unknown agreement; 409 `AGREEMENT_VERSION_NOT_OFFERED`, `AGREEMENT_PAYER_AUTHORIZING` or
 *   `PREVIOUS_ATTEMPT_IN_PROGRESS`. Nothing is written
 */
export async function withdrawAgreement(
    input: { readonly actor: Actor; readonly agreementId: string },
    ports: OfferedCardPayerClosurePorts
): Promise<{ readonly agreementId: string; readonly versionId: string }> {
    const { actor, agreementId } = input;
    // Permission precedes existence: an actor without it learns nothing about the id.
    assertAgreementStaffAccess({
        actor,
        subject: { class: 'ACUERDO', payerSubscriptionId: null }
    });
    const { versionId, plan } = await prepareWithdrawal(input, ports);
    const closure = await getDb().transaction(async (tx) => {
        const scopeLock = await lockAgreementScope({ tx, agreementId });
        const { offered } = await readOfferedVersion({ tx, agreementId });
        if (offered?.id !== versionId) throw agreementPayerAuthorizing();
        return closeOfferedAgreementInTx(
            {
                tx,
                scopeLock,
                versionId,
                closing: plan ? { plan, actor } : null,
                endReason: 'WITHDRAWN',
                now: ports.clock.now()
            },
            ports
        );
    });
    await closure?.afterCommit();
    return { agreementId, versionId };
}
