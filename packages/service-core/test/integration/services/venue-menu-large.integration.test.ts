import { VenueMenuItemModel, VenueMenuSectionModel, VenueModel } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import { getVenueMenu, replaceVenueMenu } from '../../../src/services/venue/venue.menu';
import { closeServiceTestPool, seedVenue, withServiceTestTransaction } from './helpers';

async function seedLargeMenu({ tx }: { tx: Parameters<typeof seedVenue>[0] }) {
    const { venueId, ownerId } = await seedVenue(tx);
    const sectionModel = new VenueMenuSectionModel();
    const itemModel = new VenueMenuItemModel();
    const expected = [];
    for (const [displayOrder, count] of [100, 100, 50].entries()) {
        const name = `Course ${displayOrder}`;
        const section = await sectionModel.create({ venueId, name, displayOrder }, tx);
        const items = Array.from({ length: count }, (_, index) => `${name} dish ${index}`);
        for (const [index, item] of items.entries()) {
            await itemModel.create(
                { venueId, sectionId: section.id, name: item, displayOrder: index },
                tx
            );
        }
        expected.push({ name, items });
    }
    return { venueId, ownerId, expected, itemModel };
}

describe('large venue menu', () => {
    afterAll(closeServiceTestPool);

    it('reads all 250 dishes in their original sections and order', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { venueId, expected } = await seedLargeMenu({ tx });
            const result = await getVenueMenu(new VenueModel(), { venueId }, { tx });
            expect(result.error).toBeUndefined();
            const sections = result.data?.sections;
            expect(sections?.flatMap((section) => section.items)).toHaveLength(250);
            expect(
                sections?.map(({ name, items }) => ({
                    name,
                    items: items.map((item) => item.name)
                }))
            ).toEqual(expected);
        });
    });

    it('preserves all 250 rows when saving the menu that was read', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { venueId, ownerId, itemModel } = await seedLargeMenu({ tx });
            const model = new VenueModel();
            const result = await getVenueMenu(model, { venueId }, { tx });
            if (!result.data) throw new Error(`Menu read failed: ${result.error?.message}`);
            const saved = await replaceVenueMenu(
                model,
                { id: ownerId, roles: [], permissions: [PermissionEnum.VENUE_EDIT_OWN] },
                { venueId, menu: { sections: result.data.sections } },
                { tx }
            );
            expect(saved.error).toBeUndefined();
            expect(await itemModel.count({ venueId }, { tx })).toBe(250);
        });
    });
});
