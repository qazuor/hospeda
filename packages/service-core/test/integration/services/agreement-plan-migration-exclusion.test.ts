import { billingOptions, eq, planVersions } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';
import { readPlanMigrationCohort } from '../../../src/services/billing/plan-migration/plan-migration-cohort.js';
import { previewPlanMigration } from '../../../src/services/billing/plan-migration/plan-migration-preview.service.js';
import { seedAgreement } from './agreement-fixtures.ts';
import { closeServiceTestPool, getServiceTestDb } from './helpers.ts';
import {
    createPlanMigrationCase,
    insertMigrationVersion,
    migrationClock
} from './support/plan-migration-fixtures.js';
import { nextPlanVersionRank } from './support/plan-version-rank.js';

afterAll(closeServiceTestPool);

type Scenario = Awaited<ReturnType<typeof createPlanMigrationCase>>;

async function seedCustomerAgreement(scenario: Scenario) {
    const customerUserId = scenario.predecessor.userId;
    if (!customerUserId) throw new Error('Customer missing');
    await getServiceTestDb().transaction(async (tx) =>
        seedAgreement({
            tx,
            userId: customerUserId,
            state: 'ACTIVE',
            lines: [{ vertical: 'tourist' }]
        })
    );
    return customerUserId;
}

async function seedTarget(scenario: Scenario, inheritsTouristVip: boolean) {
    const [existing] = await getServiceTestDb()
        .select({ planId: planVersions.planId })
        .from(planVersions)
        .where(eq(planVersions.id, scenario.targetPlanVersionId));
    if (!existing) throw new Error('Existing target version missing');
    const target = await insertMigrationVersion({
        planId: existing.planId,
        previousVersionId: scenario.targetPlanVersionId,
        rank: nextPlanVersionRank(),
        sellable: true,
        graceDays: 10,
        allowsPause: false,
        inheritsTouristVip
    });
    await getServiceTestDb().insert(billingOptions).values({
        planVersionId: target.id,
        cycle: 'monthly',
        amount: 300000,
        currency: 'ARS'
    });
    scenario.verticals.setPlanPolicy({
        planVersionId: target.id,
        policy: { graceDays: 10, allowsPause: false, current: true, sellable: true }
    });
    scenario.verticals.setChangeDirection({
        fromPlanVersionId: scenario.planVersionId,
        toPlanVersionId: target.id,
        direction: 'UP'
    });
    return target;
}

describe('agreement plan-migration exclusion (AC-7.10 / D26 for S37)', () => {
    it('excludes a cohort row with a live agreement tourist child for a VIP-inheriting target', async () => {
        const seeded = await createPlanMigrationCase();
        const customerUserId = await seedCustomerAgreement(seeded);
        const target = await seedTarget(seeded, true);
        const preview = await previewPlanMigration({
            actor: seeded.actor,
            input: {
                sourcePlanVersionId: seeded.planVersionId,
                targetPlanVersionId: target.id
            },
            verticals: seeded.verticals,
            clock: migrationClock
        });
        expect(
            preview.rows.find((row) => row.subscriptionId === seeded.predecessor.id)
        ).toMatchObject({
            outcome: 'EXCLUDED',
            excludedReason: 'AGREEMENT_TOURIST_VIP_REDUNDANT'
        });
        expect(preview.rows.find((row) => row.userId === customerUserId)?.userId).toBe(
            customerUserId
        );
    });

    it('keeps a cohort row with a live agreement tourist child for a non-VIP target', async () => {
        const seeded = await createPlanMigrationCase();
        await seedCustomerAgreement(seeded);
        const target = await seedTarget(seeded, false);
        const preview = await previewPlanMigration({
            actor: seeded.actor,
            input: {
                sourcePlanVersionId: seeded.planVersionId,
                targetPlanVersionId: target.id
            },
            verticals: seeded.verticals,
            clock: migrationClock
        });
        const row = preview.rows.find((row) => row.subscriptionId === seeded.predecessor.id);
        expect(row).toBeDefined();
        expect(row?.excludedReason).not.toBe('AGREEMENT_TOURIST_VIP_REDUNDANT');
        expect(row?.outcome).toBe('PENDIENTE');
    });

    it('flags the tourist child and never lets a child enter the cohort', async () => {
        const seeded = await createPlanMigrationCase();
        const customerUserId = seeded.predecessor.userId;
        if (!customerUserId) throw new Error('Customer missing');
        const agreement = await getServiceTestDb().transaction(async (tx) =>
            seedAgreement({
                tx,
                userId: customerUserId,
                state: 'ACTIVE',
                lines: [{ vertical: 'tourist' }]
            })
        );
        const childId = agreement.childIds[0];
        if (!childId) throw new Error('Fixture has no child');
        const cohort = await readPlanMigrationCohort({ sourcePlanVersionId: seeded.planVersionId });
        expect(cohort.map((row) => row.subscriptionId)).not.toContain(agreement.payerId);
        expect(cohort.map((row) => row.subscriptionId)).not.toContain(childId);
        const customerRow = cohort.find((row) => row.userId === customerUserId);
        expect(customerRow?.hasAgreementTouristChild).toBe(true);
        expect(customerRow?.alreadyInMigration).toBe(false);
    });
});
