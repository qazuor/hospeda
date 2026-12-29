import {
    agreementLinkModel,
    agreementModel,
    agreements,
    agreementVersions,
    type DrizzleClient,
    domainEventModel,
    eq,
    reconciliationMarkModel,
    SYSTEM_USER_ID
} from '@repo/db';
import { liftReconciliationMark } from '../reconciliation/lift-reconciliation-mark.service';
import type { PayerTransition } from './payer-transition.ts';

type EndingTransition = Extract<PayerTransition, { kind: 'CANCELLED' | 'CHARGE_DECLINED' }>;

/** An ended agreement authorizes nothing: every link still alive, on any version, is revoked. */
async function closeAgreementLinksInPropagation(input: {
    readonly tx: DrizzleClient;
    readonly agreementId: string;
    readonly now: Date;
}): Promise<void> {
    const { tx, agreementId, now } = input;
    await agreementLinkModel.revokeByAgreement({ agreementId, reason: 'VERSION_CLOSED', now }, tx);
}

/** AG4's sole implementation: called only by propagation while the aggregate lock is held. */
export async function endAgreementInPropagation(input: {
    readonly tx: DrizzleClient;
    readonly payerSubscriptionId: string;
    readonly versionId: string;
    readonly transition: EndingTransition;
    readonly now: Date;
    readonly actorId?: string;
}): Promise<void> {
    const { tx, versionId, transition, now } = input;
    const agreementId = transition.scopeLock.agreementId;
    const [agreement] = await tx.select().from(agreements).where(eq(agreements.id, agreementId));
    const versions = await tx
        .select()
        .from(agreementVersions)
        .where(eq(agreementVersions.agreementId, agreementId));
    if (
        agreement?.status !== 'ACTIVE' ||
        !versions.some((version) => version.id === versionId && version.status === 'ACTIVE')
    )
        return;
    if (
        !(await agreementModel.transitionVersion({
            tx,
            versionId,
            from: 'ACTIVE',
            to: 'ENDED',
            now
        }))
    )
        throw new Error('Agreement active version changed during AG4');
    const applying = versions.find((version) => version.status === 'APPLYING');
    if (applying) {
        if (
            !(await agreementModel.transitionVersion({
                tx,
                versionId: applying.id,
                from: 'APPLYING',
                to: 'FAILED',
                now
            }))
        )
            throw new Error('Agreement applying version changed during AG4');
        await domainEventModel.insert({
            tx,
            eventType: 'agreement_version.failed',
            entityType: 'agreement_version',
            entityId: applying.id,
            actorType: input.actorId ? 'admin' : 'job',
            actorId: input.actorId ?? SYSTEM_USER_ID,
            correlationId: crypto.randomUUID(),
            occurredAt: now,
            changes: [{ field: 'status', old: 'APPLYING', new: 'FAILED' }],
            reason: 'AGREEMENT_ENDED'
        });
        const mark = await reconciliationMarkModel.findOpen({
            tx,
            subject: { kind: 'SUBSCRIPTION', subscriptionId: input.payerSubscriptionId },
            reason: 'VERSION_DE_ACUERDO_SIN_APLICAR'
        });
        if (mark)
            await liftReconciliationMark(
                {
                    tx,
                    markId: mark.id,
                    expectedVersion: mark.version,
                    liftedBy: input.actorId ?? SYSTEM_USER_ID
                },
                { clock: { now: () => now } }
            );
    }
    if (
        !(await agreementModel.transitionAgreement({
            tx,
            agreementId,
            from: 'ACTIVE',
            to: 'ENDED',
            now,
            endReason:
                transition.kind === 'CHARGE_DECLINED' ? 'FIRST_CHARGE_DECLINED' : transition.cause
        }))
    )
        throw new Error('Agreement changed during AG4');
    await closeAgreementLinksInPropagation({ tx, agreementId, now });
}
