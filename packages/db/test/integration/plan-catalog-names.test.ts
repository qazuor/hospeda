/**
 * HOS-2783 spec 6.8: the plan and add-on name lookups the WhatsApp usage panel
 * reads. Read-only over the catalog rows the migrations load.
 */
import { randomUUID } from 'node:crypto';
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
        // Arrange. The add-on catalog is truncated by any earlier file that calls
        // withCleanSlate, so this test owns its fixture instead of reading migrated rows.
        const pool = getTestPool();
        const slug = `names-${randomUUID()}`;
        const { rows: addonRows } = await pool.query<{ id: string }>(
            "INSERT INTO addon (slug, name) VALUES ($1, 'Names fixture') RETURNING id",
            [slug]
        );
        const addonId = addonRows[0]?.id;
        if (!addonId) throw new Error('add-on fixture missing');
        // addon_version is immutable (no DELETE); the unique slug keeps the row harmless
        // and the next withCleanSlate discards it.
        const { rows } = await pool.query<{ id: string }>(
            "INSERT INTO addon_version (addon_id, validity, validity_days, scope_type) VALUES ($1, 'FIXED_DAYS', 30, 'USER') RETURNING id",
            [addonId]
        );
        const versionId = rows[0]?.id;
        if (!versionId) throw new Error('add-on version fixture missing');

        // Act
        const byVersion = await model.findAddonNamesByVersionIds({ versionIds: [versionId] });

        // Assert
        expect([...byVersion]).toEqual([[versionId, 'Names fixture']]);
    });

    it('answers an empty map without querying when no id is asked', async () => {
        expect((await model.findPlanNamesByVersionIds({ versionIds: [] })).size).toBe(0);
        expect((await model.findAddonNamesByVersionIds({ versionIds: [] })).size).toBe(0);
        expect((await model.findPlanNamesByPlanIds({ planIds: [] })).size).toBe(0);
    });
});
