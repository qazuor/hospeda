import { PermissionEnum } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import { listPlanMigrationOptions } from '../../../src/services/billing/plan-migration/plan-migration-options.service.js';
import { listRetiredPlanVersions } from '../../../src/services/billing/plan-migration/plan-migration-retired-versions.service.js';
import { readAdminPlanCatalog } from '../../../src/services/plan-catalog/plan-catalog.admin-reader.js';
import { loadCatalog } from '../../../src/services/plan-catalog/plan-publication.reader.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { seedPrivatePlan } from './support/private-plan-fixtures.js';

afterAll(closeServiceTestPool);
const actor = { id: crypto.randomUUID(), roles: [], permissions: Object.values(PermissionEnum) };

describe('private versions are absent from public administrative readers', () => {
    it('AC-2.2 / AC-2.6: admin catalog and publication rank validation ignore private plans', async () => {
        const f = await seedPrivatePlan();
        const admin = await readAdminPlanCatalog({ actor, vertical: 'venue' });
        expect(admin.plans.map(({ planId }) => planId)).toContain(f.origin);
        expect(admin.plans.map(({ planId }) => planId)).not.toContain(f.planId);
        const catalog = await loadCatalog({ client: getServiceTestDb(), vertical: 'venue' });
        expect(catalog.map(({ id }) => id)).toContain(f.origin);
        expect(catalog.map(({ id }) => id)).not.toContain(f.planId);
        expect(catalog.some(({ currentVersion }) => currentVersion?.id === f.versionId)).toBe(
            false
        );
    });
    it('AC-2.2: migrations never evaluate private versions as targets, sources or increases', async () => {
        const f = await seedPrivatePlan();
        const evaluated: string[] = [];
        const verticals = {
            planPolicy: async ({ planVersionId }: { planVersionId: string }) => {
                evaluated.push(planVersionId);
                return {
                    current: true,
                    sellable: true,
                    graceDays: 10,
                    allowsPause: false,
                    inheritsTouristVip: false
                };
            }
        };
        const options = await listPlanMigrationOptions({ actor, verticals });
        expect(
            Object.values(options.targets)
                .flat()
                .map(({ id }) => id)
        ).not.toContain(f.versionId);
        expect(options.sources.map(({ id }) => id)).not.toContain(f.versionId);
        expect(
            options.increases.some(
                ({ source, target }) => source.id === f.versionId || target.id === f.versionId
            )
        ).toBe(false);
        const retired = await listRetiredPlanVersions({ actor, verticals });
        expect(retired.items.map(({ id }) => id)).not.toContain(f.versionId);
        expect(evaluated).not.toContain(f.versionId);
    });
});
