import {
    agreementModel,
    type DrizzleClient,
    domainEventModel,
    eq,
    SYSTEM_USER_ID,
    subscriptions
} from '@repo/db';
import type { AgreementScopeLock } from './agreement-scope-lock.ts';
import { AgreementVersionRaceError } from './agreement-version-race-error.ts';
import {
    type AgreementVersionActor,
    liftAgreementApplyingMark
} from './lift-agreement-applying-mark.ts';

/** AV7, its domain event and MOT:27 lift share the caller's guarded transaction. */
export async function failAgreementVersionInTx(input: {
    readonly tx: DrizzleClient;
    readonly scopeLock: AgreementScopeLock;
    readonly payerId: string;
    readonly versionId: string;
    readonly actor: AgreementVersionActor;
    readonly now: Date;
}): Promise<void> {
    const { tx, scopeLock, versionId, actor, now } = input;
    const agreementId = await agreementModel.findAgreementIdForVersion({ tx, versionId });
    if (agreementId !== scopeLock.agreementId) throw new AgreementVersionRaceError();
    // The mark lifted below is the payer's: another agreement's payer must never reach it.
    const [payer] = await tx
        .select({ class: subscriptions.class, versionId: subscriptions.agreementVersionId })
        .from(subscriptions)
        .where(eq(subscriptions.id, input.payerId));
    if (
        payer?.class !== 'ACUERDO' ||
        !payer.versionId ||
        (await agreementModel.findAgreementIdForVersion({ tx, versionId: payer.versionId })) !==
            scopeLock.agreementId
    )
        throw new AgreementVersionRaceError();
    if (
        !(await agreementModel.transitionVersion({
            tx,
            versionId,
            from: 'APPLYING',
            to: 'FAILED',
            now
        }))
    )
        throw new AgreementVersionRaceError();
    await domainEventModel.insert({
        tx,
        eventType: 'agreement_version.failed',
        entityType: 'agreement_version',
        entityId: versionId,
        actorType: actor.type,
        actorId: actor.type === 'admin' ? actor.id : SYSTEM_USER_ID,
        correlationId: crypto.randomUUID(),
        occurredAt: now,
        reason: 'AV7',
        changes: [{ field: 'agreement_version.status', old: 'APPLYING', new: 'FAILED' }]
    });
    await liftAgreementApplyingMark(input);
}
