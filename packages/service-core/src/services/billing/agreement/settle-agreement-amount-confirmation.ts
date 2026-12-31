/**
 * What every act writes after the provider answered about a price decrease (AC-8.18): publish,
 * `apply`, `abandon` and the stale check share the re-validation under the locks and the marks, so
 * a version closed meanwhile is never written over.
 */
import {
    agreementModel,
    agreements,
    type DrizzleClient,
    eq,
    reconciliationInventoryModel
} from '@repo/db';
import { openReconciliationMark } from '../reconciliation/open-reconciliation-mark.service';
import { lockAgreementScope } from './agreement-scope-lock.ts';
import type { AgreementAmountConfirmation } from './confirm-agreement-amount.ts';
import { failAgreementVersionInTx } from './fail-agreement-version.ts';
import type { AgreementVersionActor } from './lift-agreement-applying-mark.ts';
import { promoteAgreementVersionInTx } from './promote-agreement-version.ts';

/**
 * Takes the agreement, version and payer locks and re-reads what the write relies on.
 *
 * @param input.authorizationId - When given, the payer must still hold this preapproval
 * @returns The rows under the locks; `isApplying` is true only for a version still `APPLYING`
 *   under an `ACTIVE` agreement (and the same preapproval)
 */
export async function lockAgreementVersionForSettlement(input: {
    readonly tx: DrizzleClient;
    readonly agreementId: string;
    readonly versionId: string;
    readonly payerId: string;
    readonly authorizationId?: string;
}) {
    const { tx, agreementId, versionId, payerId, authorizationId } = input;
    const scopeLock = await lockAgreementScope({ tx, agreementId });
    const versions = await agreementModel.findVersions({ tx, agreementId });
    const version = versions.find((row) => row.id === versionId);
    const active = versions.find((row) => row.status === 'ACTIVE');
    const [agreement] = await tx
        .select({ status: agreements.status })
        .from(agreements)
        .where(eq(agreements.id, agreementId));
    const locked = await reconciliationInventoryModel.lockSubscriptionForLink({
        subscriptionId: payerId,
        tx
    });
    if (!locked) throw new Error('Agreement payer disappeared');
    const sameAuthorization =
        authorizationId === undefined || locked.providerLink?.providerId === authorizationId;
    return {
        scopeLock,
        version,
        active,
        agreementStatus: agreement?.status,
        payer: locked.subscription,
        isApplying:
            version?.status === 'APPLYING' && agreement?.status === 'ACTIVE' && sameAuthorization
    };
}

/** MOT:5 on the payer: the provider holds an amount other than the one now expected. */
export async function openAgreementAmountDivergence(input: {
    readonly tx: DrizzleClient;
    readonly payerId: string;
    readonly actor: AgreementVersionActor;
    readonly expectedMinor: number;
    readonly providerMinor: number;
}): Promise<void> {
    await openReconciliationMark({
        tx: input.tx,
        subject: { kind: 'SUBSCRIPTION', subscriptionId: input.payerId },
        reason: 'DIVERGENCIA_DE_MONTO',
        actor: input.actor,
        correlationId: crypto.randomUUID(),
        detail: [
            { field: 'reconciliation_mark.expected_minor', new: input.expectedMinor },
            { field: 'provider.authorization_amount_minor', new: input.providerMinor }
        ]
    });
}

/** `SETTLED` wrote the outcome; the other two wrote no version row. */
export type AgreementSettlement = 'SETTLED' | 'NOT_APPLYING' | 'PAYER_NOT_ACTIVE';

/**
 * Writes one provider outcome on an `APPLYING` version: confirmed promotes it, refused fails it,
 * unknown opens (or accumulates) MOT:27. It returns instead of throwing so the one mark a
 * mismatch may open commits.
 *
 * @param input.requireActivePayer - For an act that sent nothing and only promotes: refuse when
 *   the payer stopped charging normally
 */
export async function settleAgreementAmountConfirmation(input: {
    readonly tx: DrizzleClient;
    readonly agreementId: string;
    readonly versionId: string;
    readonly payerId: string;
    readonly authorizationId?: string;
    readonly actor: AgreementVersionActor;
    readonly confirmation: AgreementAmountConfirmation;
    readonly requireActivePayer?: boolean;
    readonly now: Date;
}): Promise<AgreementSettlement> {
    const { tx, versionId, payerId, actor, confirmation, now } = input;
    const held = await lockAgreementVersionForSettlement(input);
    const { scopeLock, version, active, payer } = held;
    if (!held.isApplying) {
        // Abandoned on a read of the old amount, yet the provider now charges the new one. The
        // job writes nothing on a mismatch (AC-8.18).
        if (
            actor.type === 'admin' &&
            held.agreementStatus === 'ACTIVE' &&
            version?.status === 'FAILED' &&
            active &&
            confirmation.outcome === 'CONFIRMED'
        )
            await openAgreementAmountDivergence({
                tx,
                payerId,
                actor,
                expectedMinor: active.amountMinor,
                providerMinor: version.amountMinor
            });
        return 'NOT_APPLYING';
    }
    if (input.requireActivePayer && payer.status !== 'ACTIVE') return 'PAYER_NOT_ACTIVE';
    if (confirmation.outcome === 'CONFIRMED') {
        if (!active) throw new Error('Active agreement without an ACTIVE version');
        await promoteAgreementVersionInTx({
            tx,
            scopeLock,
            payerId,
            activeVersionId: active.id,
            applyingVersionId: versionId,
            fromChargeAt: confirmation.nextChargeAt ?? payer.nextChargeAt,
            actor,
            now
        });
    } else if (confirmation.outcome === 'REFUSED')
        await failAgreementVersionInTx({ tx, scopeLock, payerId, versionId, actor, now });
    else
        await openReconciliationMark({
            tx,
            subject: { kind: 'SUBSCRIPTION', subscriptionId: payerId },
            reason: 'VERSION_DE_ACUERDO_SIN_APLICAR',
            actor,
            correlationId: crypto.randomUUID()
        });
    return 'SETTLED';
}
