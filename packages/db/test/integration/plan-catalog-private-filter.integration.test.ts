import { afterAll, describe, expect, it } from 'vitest';
import { PlanCatalogModel } from '../../src/models/plan-catalog/plan-catalog.model.ts';
import { plans, planVersions } from '../../src/schemas/vertical/plan-catalog.dbschema.ts';
import { closeTestPool, withTestTransaction } from './helpers.ts';

afterAll(closeTestPool);

describe('private catalog reads', () => {
    it('AC-2.2 / AC-2.4: hides private versions publicly but preserves identity reads and reuse', async () => {
        await withTestTransaction(async (tx) => {
            const origin = crypto.randomUUID();
            const privateId = crypto.randomUUID();
            await tx
                .insert(plans)
                .values({ id: origin, vertical: 'venue', slug: origin, name: 'Public' });
            await tx.insert(plans).values({
                id: privateId,
                vertical: 'venue',
                slug: privateId,
                name: 'Reusable',
                visibility: 'PRIVATE',
                originPlanId: origin
            });
            const publicVersion = crypto.randomUUID();
            const privateVersion = crypto.randomUUID();
            const oldPrivateVersion = crypto.randomUUID();
            const unsellable = crypto.randomUUID();
            await tx.insert(plans).values({
                id: unsellable,
                vertical: 'venue',
                slug: unsellable,
                name: 'Unavailable',
                visibility: 'PRIVATE',
                originPlanId: origin
            });
            await tx.insert(planVersions).values([
                {
                    id: publicVersion,
                    planId: origin,
                    visibility: 'PUBLIC',
                    vertical: 'venue',
                    rank: 98765,
                    sellable: true,
                    current: true,
                    trialDays: 0,
                    allowsPause: false
                },
                {
                    id: privateVersion,
                    planId: privateId,
                    visibility: 'PRIVATE',
                    vertical: 'venue',
                    rank: 0,
                    sellable: true,
                    current: true,
                    trialDays: 0,
                    allowsPause: false
                },
                {
                    id: oldPrivateVersion,
                    planId: privateId,
                    visibility: 'PRIVATE',
                    vertical: 'venue',
                    rank: 0,
                    sellable: true,
                    current: false,
                    trialDays: 0,
                    allowsPause: false
                },
                {
                    planId: unsellable,
                    visibility: 'PRIVATE',
                    vertical: 'venue',
                    rank: 0,
                    sellable: false,
                    current: true,
                    trialDays: 0,
                    allowsPause: false
                }
            ]);
            const model = new PlanCatalogModel();
            const listed = await model.findSellableCurrentVersions({ vertical: 'venue', tx });
            expect(listed.map(({ id }) => id)).toContain(publicVersion);
            expect(listed.map(({ id }) => id)).not.toContain(privateVersion);
            expect(await model.findPlanVersion({ id: privateVersion, tx })).toMatchObject({
                id: privateVersion,
                visibility: 'PRIVATE'
            });
            expect(await model.findPlanVersionSummary({ id: privateVersion, tx })).toMatchObject({
                id: privateVersion
            });
            expect(await model.findCurrentPlanVersion({ planId: privateId, tx })).toMatchObject({
                id: privateVersion
            });
            // Other files of this worker's database may commit private plans of their own.
            const ownPlans = [origin, privateId, unsellable];
            const selectable = async (input: { vertical?: 'venue' | 'tourist' }) =>
                (await model.findAgreementSelectableVersions({ ...input, tx })).filter(
                    ({ planId }) => ownPlans.includes(planId)
                );
            const selected = await selectable({ vertical: 'venue' });
            expect(selected).toEqual([
                expect.objectContaining({ id: privateVersion, planId: privateId, name: 'Reusable' })
            ]);
            expect(await selectable({ vertical: 'venue' })).toEqual(selected);
            expect(await selectable({ vertical: 'tourist' })).toEqual([]);
            expect(await selectable({})).toEqual(selected);
        });
    });
});
