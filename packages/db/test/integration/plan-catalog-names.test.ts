/**
 * HOS-2783 spec 6.8: the plan and add-on name lookups the WhatsApp usage panel
 * reads. Read-only over the catalog rows the migrations load.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setDb } from '../../src/client.ts';
import { PlanCatalogModel } from '../../src/models/plan-catalog/plan-catalog.model.ts';
import { closeTestPool, getTestDb, getTestPool } from './helpers.ts';

const model = new PlanCatalogModel();

beforeAll(() => {
    setDb(getTestDb());
});

afterAll(async () => {
    await closeTestPool();
});

describe('PlanCatalogModel name lookups', () => {
    it('names a plan by plan id and by plan version id, and skips unknown ids', async () => {
        // Arrange
        const { rows } = await getTestPool().query<{
            plan_id: string;
            version_id: string;
            name: string;
        }>(
            'SELECT p.id AS plan_id, v.id AS version_id, p.name FROM plan_version v JOIN plan p ON p.id = v.plan_id ORDER BY v.id LIMIT 1'
        );
        const row = rows[0];
        if (!row) throw new Error('the migrated catalog has no plan version');
        const unknown = '00000000-0000-4000-8000-000000000000';

        // Act
        const byPlan = await model.findPlanNamesByPlanIds({ planIds: [row.plan_id, unknown] });
        const byVersion = await model.findPlanNamesByVersionIds({
            versionIds: [row.version_id, unknown]
        });

        // Assert
        expect([...byPlan]).toEqual([[row.plan_id, row.name]]);
        expect([...byVersion]).toEqual([[row.version_id, row.name]]);
    });

    it('names an add-on by add-on version id', async () => {
        // Arrange
        const { rows } = await getTestPool().query<{ version_id: string; name: string }>(
            'SELECT v.id AS version_id, a.name FROM addon_version v JOIN addon a ON a.id = v.addon_id ORDER BY v.id LIMIT 1'
        );
        const row = rows[0];
        if (!row) throw new Error('the migrated catalog has no add-on version');

        // Act
        const byVersion = await model.findAddonNamesByVersionIds({ versionIds: [row.version_id] });

        // Assert
        expect([...byVersion]).toEqual([[row.version_id, row.name]]);
    });

    it('answers an empty map without querying when no id is asked', async () => {
        expect((await model.findPlanNamesByVersionIds({ versionIds: [] })).size).toBe(0);
        expect((await model.findAddonNamesByVersionIds({ versionIds: [] })).size).toBe(0);
        expect((await model.findPlanNamesByPlanIds({ planIds: [] })).size).toBe(0);
    });
});
