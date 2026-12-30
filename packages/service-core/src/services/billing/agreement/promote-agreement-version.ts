import { agreementModel, and, type DrizzleClient, eq, subscriptions } from '@repo/db';
import { enqueueAgreementPriceDecreasedNotice } from './agreement-price-decreased-notice.ts';
import type { AgreementScopeLock } from './agreement-scope-lock.ts';
import { AgreementVersionRaceError } from './agreement-version-race-error.ts';
import {
    type AgreementVersionActor,
    liftAgreementApplyingMark
} from './lift-agreement-applying-mark.ts';

/** AV5 precedes AV4 to preserve the unique ACTIVE version; any lost write aborts all effects. */
export async function promoteAgreementVersionInTx(input: {
    readonly tx: DrizzleClient;
    readonly scopeLock: AgreementScopeLock;
    readonly payerId: string;
    readonly activeVersionId: string;
    readonly applyingVersionId: string;
    readonly fromChargeAt: Date | null;
    readonly actor: AgreementVersionActor;
    readonly now: Date;
}): Promise<void> {
    const { tx, scopeLock, payerId, activeVersionId, applyingVersionId, now } = input;
    const versions = await agreementModel.findVersions({ tx, agreementId: scopeLock.agreementId });
    const active = versions.find(
        (version) => version.id === activeVersionId && version.status === 'ACTIVE'
    );
    const applying = versions.find(
        (version) => version.id === applyingVersionId && version.status === 'APPLYING'
    );
    const [payer] = await tx.select().from(subscriptions).where(eq(subscriptions.id, payerId));
    if (
        !active ||
        !applying ||
        payer?.class !== 'ACUERDO' ||
        payer.agreementVersionId !== activeVersionId
    )
        throw new AgreementVersionRaceError();
    if (
        !(await agreementModel.transitionVersion({
            tx,
            versionId: activeVersionId,
            from: 'ACTIVE',
            to: 'SUPERSEDED',
            now
        }))
    )
        throw new AgreementVersionRaceError();
    if (
        !(await agreementModel.transitionVersion({
            tx,
            versionId: applyingVersionId,
            from: 'APPLYING',
            to: 'ACTIVE',
            now
        }))
    )
        throw new AgreementVersionRaceError();
    const moved = await tx
        .update(subscriptions)
        .set({ agreementVersionId: applyingVersionId, updatedAt: now })
        .where(
            and(
                eq(subscriptions.id, payerId),
                eq(subscriptions.status, payer.status),
                eq(subscriptions.agreementVersionId, activeVersionId)
            )
        )
        .returning({ id: subscriptions.id });
    if (moved.length === 0) throw new AgreementVersionRaceError();
    await enqueueAgreementPriceDecreasedNotice({
        tx,
        agreementId: scopeLock.agreementId,
        versionId: applyingVersionId,
        oldAmountMinor: active.amountMinor,
        newAmountMinor: applying.amountMinor,
        fromChargeAt: input.fromChargeAt
    });
    await liftAgreementApplyingMark(input);
}
