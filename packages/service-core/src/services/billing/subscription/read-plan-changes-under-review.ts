import { and, getDb, inArray, isNull, reconciliationMarks } from '@repo/db';

/**
 * Reads which ACTIVE subscriptions cannot change plan because a charge is under review.
 *
 * Mirrors `checkSuccessionTarget`: any open reconciliation mark refuses the succession of an
 * ACTIVE subscription (`MARKED_NOT_SUCCEEDABLE`), whatever its reason. Other states depend on
 * the provider and are not answered here, so pass only ACTIVE subscriptions.
 *
 * @param input.subscriptionIds - The ACTIVE subscriptions to check.
 * @returns The ids that have at least one open mark.
 */
export async function readPlanChangesUnderReview(input: {
    readonly subscriptionIds: readonly string[];
}): Promise<ReadonlySet<string>> {
    if (input.subscriptionIds.length === 0) return new Set();
    const marks = await getDb()
        .select({ subscriptionId: reconciliationMarks.subscriptionId })
        .from(reconciliationMarks)
        .where(
            and(
                inArray(reconciliationMarks.subscriptionId, [...input.subscriptionIds]),
                isNull(reconciliationMarks.liftedAt)
            )
        );
    return new Set(marks.flatMap(({ subscriptionId }) => subscriptionId ?? []));
}
