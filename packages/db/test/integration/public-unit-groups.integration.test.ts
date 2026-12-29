/**
 * The unit groups of the public detail and the ones of the listing card (HOS-55 U9.1) are the same
 * units at the same price.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { findPublicUnitGroups } from '../../src/models/accommodation/public-unit-groups.ts';
import { findUnitSummariesForPage } from '../../src/models/accommodation/unit-group-summaries.ts';
import { closeTestPool, withTestTransaction } from './helpers.ts';
import { seedComplex, seedOwner, seedUnit } from './support/accommodation-units.ts';

afterAll(async () => {
    await closeTestPool();
});

describe('findPublicUnitGroups', () => {
    it('agrees with the listing card about names, prices and operative units', async () => {
        await withTestTransaction(async (tx) => {
            const owner = await seedOwner({ db: tx });
            const { id, groups } = await seedComplex({
                tx,
                owner,
                groups: [
                    { name: 'Second', sortOrder: 2, priceMinor: 1_250_050, units: 3 },
                    { name: 'First', sortOrder: 1, saleMode: 'BED', priceMinor: 700_000 },
                    { name: 'Repair', unit: { outOfService: true } }
                ]
            });
            const unitGroupId = groups[0]?.groupId as string;
            await seedUnit({ db: tx, accommodationId: id, unitGroupId, status: 'DRAFT' });

            const detail = await findPublicUnitGroups({ accommodationId: id, tx });
            const card = (
                await findUnitSummariesForPage({ accommodationIds: [id], params: {}, tx })
            ).get(id);

            expect(detail.map(({ name, operativeCount }) => [name, operativeCount])).toEqual([
                ['First', 1],
                ['Second', 3]
            ]);
            expect(detail.map(({ name, price, saleMode }) => ({ name, price, saleMode }))).toEqual(
                card?.unitGroupSummaries
            );
            expect(card?.unitCount).toBe(4);
        });
    });

    it('throws when the read fails, and never answers an empty list', async () => {
        await expect(findPublicUnitGroups({ accommodationId: 'not-a-uuid' })).rejects.toThrow();
    });
});
