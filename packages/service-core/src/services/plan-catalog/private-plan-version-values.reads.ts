/** The values plan versions store, for the readers and writers of private plans (HOS-2211). */
import { type DrizzleClient, inArray, planVersionEntitlements, planVersionLimits } from '@repo/db';

const byKey = (a: { key: string }, b: { key: string }) => (a.key < b.key ? -1 : 1);

/** The entitlements and limits of each given version, sorted by key. */
export async function readVersionValues({
    db,
    versionIds
}: {
    readonly db: DrizzleClient;
    readonly versionIds: string[];
}) {
    const entitlements =
        versionIds.length === 0
            ? []
            : await db
                  .select()
                  .from(planVersionEntitlements)
                  .where(inArray(planVersionEntitlements.planVersionId, versionIds));
    const limits =
        versionIds.length === 0
            ? []
            : await db
                  .select()
                  .from(planVersionLimits)
                  .where(inArray(planVersionLimits.planVersionId, versionIds));
    return (versionId: string) => ({
        entitlements: entitlements
            .filter((row) => row.planVersionId === versionId)
            .map(({ key, planQuota }) => ({ key, planQuota }))
            .sort(byKey),
        limits: limits
            .filter((row) => row.planVersionId === versionId)
            .map(({ key, value }) => ({ key, value }))
            .sort(byKey)
    });
}
