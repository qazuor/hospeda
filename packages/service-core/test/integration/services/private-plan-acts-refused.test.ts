import {
    billingOptions,
    eq,
    permanentGrants,
    planCatalogModel,
    planMigrations,
    planVersions
} from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { createPlanCatalogInverse } from '@repo/verticals';
import { afterAll, describe, expect, it } from 'vitest';
import { grantPermanentGrant } from '../../../src/services/billing/grant/permanent-grant.service.js';
import { previewPermanentGrant } from '../../../src/services/billing/grant/permanent-grant-preview.js';
import { launchPlanMigration } from '../../../src/services/billing/plan-migration/plan-migration-launch.service.js';
import { previewPlanMigration } from '../../../src/services/billing/plan-migration/plan-migration-preview.service.js';
import {
    previewCyclePrice,
    setCyclePrice
} from '../../../src/services/billing/pricing/cycle-price.service.js';
import {
    previewPlanVersion,
    publishPlanVersion
} from '../../../src/services/plan-catalog/plan-publication.service.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { createPreviewScenario } from './support/permanent-grant-preview-fixtures.js';
import { seedPrivatePlan } from './support/private-plan-fixtures.js';

afterAll(closeServiceTestPool);
const actor = { id: crypto.randomUUID(), roles: [], permissions: Object.values(PermissionEnum) };
const refusal = { code: 'VALIDATION_ERROR', reason: 'PRIVATE_PLAN_VERSION_NOT_ALLOWED' };
const content = {
    rank: 0,
    current: true,
    sellable: true,
    trialDays: 0,
    graceDays: 10,
    allowsPause: false,
    inheritsTouristVip: false,
    entitlements: [],
    limits: []
};

describe('private plan acts refuse before writes', () => {
    it('AC-2.12: cycle preview and confirmation reject private versions', async () => {
        const f = await seedPrivatePlan();
        const input = { planVersionId: f.versionId, cycle: 'monthly', amount: 1500 };
        await expect(previewCyclePrice({ actor, input })).rejects.toMatchObject(refusal);
        await expect(
            setCyclePrice({
                actor,
                input: { ...input, confirmed: true, expectedPreviousAmount: null },
                correlationId: crypto.randomUUID()
            })
        ).rejects.toMatchObject(refusal);
        expect(
            await getServiceTestDb()
                .select()
                .from(billingOptions)
                .where(eq(billingOptions.planVersionId, f.versionId))
        ).toEqual([]);
    });
    it('AC-2.9: public preview and publication reject a PRIVATE plan', async () => {
        const f = await seedPrivatePlan();
        const before = await getServiceTestDb()
            .select()
            .from(planVersions)
            .where(eq(planVersions.planId, f.planId));
        await expect(
            previewPlanVersion({ actor, planId: f.planId, content })
        ).rejects.toMatchObject(refusal);
        await expect(
            publishPlanVersion({ actor, planId: f.planId, content, now: new Date() })
        ).rejects.toMatchObject(refusal);
        expect(
            await getServiceTestDb()
                .select()
                .from(planVersions)
                .where(eq(planVersions.planId, f.planId))
        ).toEqual(before);
    });
    it('AC-2.12: permanent grant preview and grant reject the private floor', async () => {
        const f = await seedPrivatePlan();
        const scenario = await createPreviewScenario();
        const raw = {
            actor: scenario.actor,
            beneficiaryUserId: scenario.userId,
            includesAddons: false,
            reason: 'Private floor refusal',
            anchors: [{ vertical: 'venue', planId: f.planId, floorPlanVersionId: f.versionId }]
        };
        await expect(previewPermanentGrant(raw, scenario.ports)).rejects.toMatchObject(refusal);
        await expect(grantPermanentGrant(raw, scenario.ports)).rejects.toMatchObject(refusal);
        expect(
            await getServiceTestDb()
                .select()
                .from(permanentGrants)
                .where(eq(permanentGrants.beneficiaryUserId, scenario.userId))
        ).toEqual([]);
    });
    it('AC-2.12: migration preview and launch reject private sources and targets', async () => {
        const f = await seedPrivatePlan();
        const publicId = crypto.randomUUID();
        await getServiceTestDb().insert(planVersions).values({
            id: publicId,
            planId: f.origin,
            vertical: 'venue',
            rank: 912345,
            sellable: false,
            current: true,
            trialDays: 0,
            allowsPause: false
        });
        const verticals = createPlanCatalogInverse({ reader: planCatalogModel });
        for (const [sourcePlanVersionId, targetPlanVersionId] of [
            [f.versionId, publicId],
            [publicId, f.versionId]
        ]) {
            const input = { sourcePlanVersionId, targetPlanVersionId };
            await expect(previewPlanMigration({ actor, input, verticals })).rejects.toMatchObject(
                refusal
            );
            await expect(
                launchPlanMigration({
                    actor,
                    input: { ...input, cohortFingerprint: '0'.repeat(64) },
                    verticals
                })
            ).rejects.toMatchObject(refusal);
        }
        expect(
            await getServiceTestDb()
                .select()
                .from(planMigrations)
                .where(eq(planMigrations.sourcePlanVersionId, f.versionId))
        ).toEqual([]);
    });
});
