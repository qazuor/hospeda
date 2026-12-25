/**
 * HOS-3206: a running free trial is a title for the orphanhood of B/16 §4.2, so a pack bought
 * during a trial is not cancelled by the reconciliation sweep or by another subscription ending.
 * Every case runs inside a rolled-back transaction.
 */
import { type DrizzleClient, eq, planVersions, trials } from '@repo/db';
import { TrialStatusEnum, VerticalEnum } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import { isAddonInstanceOrphaned } from '../../../src/services/billing/addon/addon-orphanhood';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers';
import { orphanNow, orphanPorts, seedOrphanOwner } from './support/addon-orphan-fixtures';
import { seedCoveragePlanVersion } from './support/coverage-fixtures';

afterAll(closeServiceTestPool);

const V = VerticalEnum.ACCOMMODATION;

async function seedTrial(tx: DrizzleClient, userId: string, status: TrialStatusEnum) {
    const plan = await seedCoveragePlanVersion(tx, V);
    const [version] = await tx
        .select({ planId: planVersions.planId })
        .from(planVersions)
        .where(eq(planVersions.id, plan.planVersionId));
    if (!version) throw new Error('trial plan missing');
    await tx.insert(trials).values({
        userId,
        vertical: V,
        status,
        trialPlanId: version.planId,
        floorEntitlementsVersionId: plan.planVersionId,
        floorLimitsVersionId: plan.planVersionId,
        floorTrialPlanVersionId: plan.planVersionId,
        startedAt: orphanNow,
        endsAt: new Date(orphanNow.getTime() + 86_400_000),
        deadlinesVersion: 1,
        emailPseudonym: crypto.randomUUID().replaceAll('-', '').repeat(2)
    });
}

describe.each(['LISTING', 'USER'] as const)('HOS-3206 orphanhood of a %s pack', (scopeType) => {
    it.each([
        { status: TrialStatusEnum.TRIAL_ACTIVE, orphaned: false },
        { status: TrialStatusEnum.TRIAL_EXPIRED, orphaned: true },
        { status: TrialStatusEnum.TRIAL_CONVERTED, orphaned: true }
    ])('with only a trial in $status: orphaned = $orphaned', async ({ status, orphaned }) => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedOrphanOwner(tx);
            await seedTrial(tx, userId, status);
            const listingId = crypto.randomUUID();
            const { ports, setListing } = orphanPorts(tx);
            setListing(listingId, { vertical: V, ownerId: userId, acceptsFeature: true });

            const result = await isAddonInstanceOrphaned(
                {
                    tx,
                    instance: {
                        id: crypto.randomUUID(),
                        ownerId: userId,
                        targetId: scopeType === 'LISTING' ? listingId : null,
                        compatibleVerticals: [V]
                    },
                    scopeType
                },
                ports
            );

            expect(result).toBe(orphaned);
        });
    });
});
