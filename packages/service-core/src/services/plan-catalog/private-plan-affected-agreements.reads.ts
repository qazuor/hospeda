/**
 * Which agreements use a private plan a public launch has just enlarged
 * (HOS-2211, D45, "Public launches reach private plans").
 */
import {
    agreementVersionLines,
    agreementVersions,
    and,
    asc,
    type DrizzleClient,
    eq,
    inArray,
    planVersions,
    subscriptions
} from '@repo/db';

/** Payer states whose customer hears about an addition: the agreement is in force. */
const NOTIFIED_PAYER_STATUSES = ['ACTIVE', 'GRACE_PERIOD', 'CANCEL_SCHEDULED'] as const;

/**
 * The agreements in force with a line on ANY version of the given plans, each one once and in
 * id order. The payer names the version whose lines count, so a superseded version of the same
 * agreement does not.
 *
 * @param input.tx - The caller's transaction
 * @param input.planIds - The affected private plans
 */
export async function readAgreementsUsingPlans({
    tx,
    planIds
}: {
    readonly tx: DrizzleClient;
    readonly planIds: readonly string[];
}): Promise<readonly string[]> {
    if (planIds.length === 0) return [];
    const rows = await tx
        .selectDistinct({ id: agreementVersions.agreementId })
        .from(agreementVersionLines)
        .innerJoin(planVersions, eq(planVersions.id, agreementVersionLines.planVersionId))
        .innerJoin(
            agreementVersions,
            eq(agreementVersions.id, agreementVersionLines.agreementVersionId)
        )
        .innerJoin(subscriptions, eq(subscriptions.agreementVersionId, agreementVersions.id))
        .where(
            and(
                inArray(planVersions.planId, [...planIds]),
                inArray(subscriptions.status, [...NOTIFIED_PAYER_STATUSES])
            )
        )
        .orderBy(asc(agreementVersions.agreementId));
    return rows.map((row) => row.id);
}
