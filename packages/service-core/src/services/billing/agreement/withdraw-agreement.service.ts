import {
    agreementModel,
    agreements,
    and,
    type DrizzleClient,
    eq,
    getDb,
    inArray,
    LIVE_SUBSCRIPTION_STATUSES,
    subscriptions
} from '@repo/db';
import { ServiceErrorCode } from '@repo/schemas';
import { type Actor, ServiceError } from '../../../types';
import {
    agreementNotFound,
    agreementPayerAuthorizing,
    agreementVersionNotOffered
} from './agreement-errors.ts';
import { revokeAgreementLinks } from './agreement-link.service.ts';
import { lockAgreementScope } from './agreement-scope-lock.ts';
import {
    assertAgreementStaffAccess,
    assertNotOwnAgreement
} from './assert-agreement-staff-access.ts';
import {
    closeOfferedCardPayerInTx,
    type OfferedCardPayerClosurePlan,
    type OfferedCardPayerClosurePorts,
    prepareOfferedCardPayerClosure
} from './close-offered-card-payer.ts';

/**
 * The offer as it stands: the agreement that never activated and its `OFFERED` version, or `null`
 * when there is no such offer to withdraw. An agreement that was ever active has none.
 */
async function readOffer(input: { readonly tx: DrizzleClient; readonly agreementId: string }) {
    const { tx, agreementId } = input;
    const [agreement] = await tx
        .select({ status: agreements.status, customerUserId: agreements.customerUserId })
        .from(agreements)
        .where(eq(agreements.id, agreementId));
    if (!agreement) throw agreementNotFound();
    const versions = await agreementModel.findVersions({ tx, agreementId });
    const offered = versions.find((version) => version.status === 'OFFERED');
    return {
        customerUserId: agreement.customerUserId,
        offered: agreement.status === 'OFFERED' && offered ? offered : null
    };
}

/** The live payer of a version: at most one, by `uq_subscription_live_payer_per_version`. */
async function readLivePayer(input: { readonly tx: DrizzleClient; readonly versionId: string }) {
    const [payer] = await input.tx
        .select({ id: subscriptions.id, paymentMethod: subscriptions.paymentMethod })
        .from(subscriptions)
        .where(
            and(
                eq(subscriptions.agreementVersionId, input.versionId),
                eq(subscriptions.class, 'ACUERDO'),
                inArray(subscriptions.status, [...LIVE_SUBSCRIPTION_STATUSES])
            )
        );
    return payer ?? null;
}

/** The unlocked half: who is asked to close what, read before any lock is taken. */
async function prepareWithdrawal(
    input: { readonly actor: Actor; readonly agreementId: string },
    ports: OfferedCardPayerClosurePorts
): Promise<{ readonly versionId: string; readonly plan: OfferedCardPayerClosurePlan | null }> {
    const { actor, agreementId } = input;
    const tx = getDb();
    const { customerUserId, offered } = await readOffer({ tx, agreementId });
    assertNotOwnAgreement({ actor, customerUserId });
    if (!offered) throw agreementVersionNotOffered();
    const payer = await readLivePayer({ tx, versionId: offered.id });
    if (!payer) return { versionId: offered.id, plan: null };
    // Its open installment and its children close with it, which arrives with HOS-2211 A4b.22.
    if (payer.paymentMethod !== 'CARD')
        throw new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            'Withdrawing a MANUAL agreement with a payer is not available yet'
        );
    return {
        versionId: offered.id,
        plan: await prepareOfferedCardPayerClosure({ payer, actor }, ports)
    };
}

/**
 * Staff withdraws an offer nobody accepted (HOS-3385, AC-8.5, AC-8.6): the offered version and
 * the agreement become `WITHDRAWN`, its links are revoked (`VERSION_CLOSED`) and a pending CARD
 * payer is abandoned with its children, drifted ones forced (AC-6.13). It sends no mail of its
 * own. An agreement that was ever active is never touched.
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
 *   `PREVIOUS_ATTEMPT_IN_PROGRESS`; `INTERNAL_ERROR` with a live MANUAL payer. Nothing is written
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
        const { offered } = await readOffer({ tx, agreementId });
        if (offered?.id !== versionId) throw agreementPayerAuthorizing();
        // A payer the unlocked read did not see: the customer is at the checkout right now.
        if (!plan && (await readLivePayer({ tx, versionId }))) throw agreementPayerAuthorizing();
        const now = ports.clock.now();
        const closed = plan
            ? await closeOfferedCardPayerInTx({ tx, scopeLock, plan, actor, now }, ports)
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
            agreementId,
            from: 'OFFERED',
            to: 'WITHDRAWN',
            endReason: 'WITHDRAWN',
            now
        });
        // Zero rows abort the whole act: never an abandoned payer under a live offer.
        if (!versionWritten || !agreementWritten) throw agreementPayerAuthorizing();
        await revokeAgreementLinks({ tx, versionId, reason: 'VERSION_CLOSED', now });
        return closed;
    });
    await closure?.afterCommit();
    return { agreementId, versionId };
}
