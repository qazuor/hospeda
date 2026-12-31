/** An agreement with a price decrease still `APPLYING` (HOS-3398, HOS-3381, HOS-3380, HOS-3384). */
import * as db from '@repo/db';
import { openReconciliationMark } from '../../../../src/services/billing/reconciliation/open-reconciliation-mark.service.js';
import { getServiceTestDb } from '../helpers.js';
import { termsOf, versionsOf } from './agreement-publish-fixtures.js';

/**
 * Commits the `APPLYING` version a decrease leaves behind and, unless told otherwise, the MOT:27
 * of an unknown outcome on its payer.
 */
export async function addApplyingVersion(input: {
    readonly agreementId: string;
    readonly versionId: string;
    readonly payerId: string;
    readonly userId: string;
    readonly amountMinor: number;
    readonly createdAt?: Date;
    readonly mark?: boolean;
}): Promise<string> {
    const terms = await termsOf(input.versionId, { amountMinor: input.amountMinor });
    const versions = await versionsOf(input.agreementId);
    return getServiceTestDb().transaction(async (tx) => {
        const { versionId } = await db.agreementModel.insertVersion({
            tx,
            agreementId: input.agreementId,
            versionNumber: versions.length + 1,
            changeKind: 'DECREASE',
            status: 'APPLYING',
            createdBy: input.userId,
            now: input.createdAt ?? new Date(),
            terms
        });
        if (input.mark ?? true)
            await openReconciliationMark({
                tx,
                subject: { kind: 'SUBSCRIPTION', subscriptionId: input.payerId },
                reason: 'VERSION_DE_ACUERDO_SIN_APLICAR',
                actor: { type: 'job' },
                correlationId: crypto.randomUUID()
            });
        return versionId;
    });
}

/** The marks of one reason on a subscription. */
export async function marksOf(subscriptionId: string, reason: db.ReconciliationMarkReason) {
    const rows = await getServiceTestDb()
        .select()
        .from(db.reconciliationMarks)
        .where(db.eq(db.reconciliationMarks.subscriptionId, subscriptionId));
    return rows.filter((row) => row.reason === reason);
}

/** The domain events of one version. */
export async function versionEvents(versionId: string) {
    return getServiceTestDb()
        .select()
        .from(db.domainEvent)
        .where(db.eq(db.domainEvent.entityId, versionId));
}
