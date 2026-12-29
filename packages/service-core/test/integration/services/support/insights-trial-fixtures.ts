import { type DrizzleClient, eq, planVersions, trials } from '@repo/db';
import { TrialStatusEnum } from '@repo/schemas';
import { seedCoveragePlanVersion } from './coverage-fixtures.js';

/** A trial with its clock, or one born consumed (`clock: null`), as T6 and T8 leave it. */
export async function seedInsightsTrial(
    tx: DrizzleClient,
    input: {
        readonly userId: string;
        readonly vertical?: string;
        readonly status?: TrialStatusEnum;
        readonly clock: { readonly startedAt: Date; readonly endsAt: Date } | null;
    }
): Promise<string> {
    const vertical = input.vertical ?? 'accommodation';
    const { planVersionId } = await seedCoveragePlanVersion(tx, vertical);
    const [version] = await tx
        .select({ planId: planVersions.planId })
        .from(planVersions)
        .where(eq(planVersions.id, planVersionId));
    if (!version) throw new Error('insights trial plan missing');
    const [row] = await tx
        .insert(trials)
        .values({
            userId: input.userId,
            vertical,
            status:
                input.status ??
                (input.clock ? TrialStatusEnum.TRIAL_ACTIVE : TrialStatusEnum.TRIAL_CONVERTED),
            emailPseudonym: crypto.randomUUID().replaceAll('-', '').repeat(2),
            ...(input.clock
                ? {
                      ...input.clock,
                      trialPlanId: version.planId,
                      floorEntitlementsVersionId: planVersionId,
                      floorLimitsVersionId: planVersionId,
                      floorTrialPlanVersionId: planVersionId,
                      deadlinesVersion: 1
                  }
                : {})
        })
        .returning({ id: trials.id });
    if (!row) throw new Error('insights trial missing');
    return row.id;
}
