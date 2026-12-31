import {
    agreementLinkModel,
    agreementModel,
    agreements,
    agreementVersions,
    type DrizzleClient,
    eq
} from '@repo/db';
import { failAgreementVersionInTx } from './fail-agreement-version.ts';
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
    // AV7 before AV8: the failure reads the agreement's versions while one is still ACTIVE.
    const applying = versions.find((version) => version.status === 'APPLYING');
    if (applying)
        await failAgreementVersionInTx({
            tx,
            scopeLock: transition.scopeLock,
            payerId: input.payerSubscriptionId,
            versionId: applying.id,
            actor: input.actorId ? { type: 'admin', id: input.actorId } : { type: 'job' },
            now
        });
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
