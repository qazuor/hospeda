import { agreementVersionLines, agreementVersions, eq, subscriptions } from '@repo/db';
import { getServiceTestDb } from '../helpers.js';

/**
 * A price decrease of a seeded agreement, in one of its states. Its writer belongs to a later
 * phase: this writes the rows it leaves, with the lines of the version it replaces. An `ACTIVE`
 * one supersedes that version and anchors the payer to itself.
 */
export async function seedDecrease(input: {
    readonly agreement: {
        readonly agreementId: string;
        readonly versionId: string;
        readonly payerId: string;
        readonly userId: string;
    };
    readonly amountMinor: number;
    readonly status: 'APPLYING' | 'ACTIVE' | 'FAILED';
    readonly createdAt: Date;
    /** When it was applied or failed; required unless it is still being applied. */
    readonly settledAt?: Date;
    /** The version it replaces; the first one unless there was an earlier decrease. */
    readonly replaces?: string;
    readonly versionNumber?: number;
}): Promise<string> {
    const { agreement, amountMinor, status, createdAt, settledAt = createdAt } = input;
    const { replaces = agreement.versionId, versionNumber = 2 } = input;
    const versionId = crypto.randomUUID();
    await getServiceTestDb().transaction(async (tx) => {
        const [replaced] = await tx
            .select()
            .from(agreementVersions)
            .where(eq(agreementVersions.id, replaces));
        if (!replaced) throw new Error('Agreement version missing');
        if (status === 'ACTIVE')
            await tx
                .update(agreementVersions)
                .set({ status: 'SUPERSEDED', closedAt: settledAt })
                .where(eq(agreementVersions.id, replaces));
        await tx.insert(agreementVersions).values({
            id: versionId,
            agreementId: agreement.agreementId,
            versionNumber,
            paymentMethod: replaced.paymentMethod,
            amountMinor,
            cycle: replaced.cycle,
            graceDays: replaced.graceDays,
            changeKind: 'DECREASE',
            status,
            activatedAt: status === 'ACTIVE' ? settledAt : null,
            closedAt: status === 'FAILED' ? settledAt : null,
            createdBy: agreement.userId,
            createdAt
        });
        const lines = await tx
            .select()
            .from(agreementVersionLines)
            .where(eq(agreementVersionLines.agreementVersionId, replaces));
        await tx.insert(agreementVersionLines).values(
            lines.map(({ vertical, planVersionId }) => ({
                agreementVersionId: versionId,
                vertical,
                planVersionId
            }))
        );
        if (status === 'ACTIVE')
            await tx
                .update(subscriptions)
                .set({ agreementVersionId: versionId })
                .where(eq(subscriptions.id, agreement.payerId));
    });
    return versionId;
}
