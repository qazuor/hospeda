import { type DrizzleClient, reconciliationMarkModel, SYSTEM_USER_ID } from '@repo/db';
import { liftReconciliationMark } from '../reconciliation/lift-reconciliation-mark.service';

/** Actor of a version transition; automated transitions use the system account FK. */
export type AgreementVersionActor =
    | { readonly type: 'admin'; readonly id: string }
    | { readonly type: 'job'; readonly id?: string };

/** Lift MOT:27 through S15 in the caller's transaction, if it is open. */
export async function liftAgreementApplyingMark(input: {
    readonly tx: DrizzleClient;
    readonly payerId: string;
    readonly actor: AgreementVersionActor;
    readonly now: Date;
}): Promise<void> {
    const { tx, payerId, actor, now } = input;
    const mark = await reconciliationMarkModel.findOpen({
        tx,
        subject: { kind: 'SUBSCRIPTION', subscriptionId: payerId },
        reason: 'VERSION_DE_ACUERDO_SIN_APLICAR'
    });
    if (!mark) return;
    await liftReconciliationMark(
        {
            tx,
            markId: mark.id,
            expectedVersion: mark.version,
            liftedBy: actor.type === 'admin' ? actor.id : SYSTEM_USER_ID
        },
        { clock: { now: () => now } }
    );
}
