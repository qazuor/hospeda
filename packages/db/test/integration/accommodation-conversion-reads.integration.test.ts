/** Integration test: the list of conversions the admin reads, and their listings (HOS-4054). */
import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';
import { accommodationConversionModel } from '../../src/models/accommodation/index.ts';
import {
    accommodationConversionSources,
    accommodationConversions,
    accommodations,
    users
} from '../../src/schemas/index.ts';
import { closeTestPool, withTestTransaction } from './helpers.ts';
import { seedListing, seedOwner } from './support/accommodation-units.ts';

afterAll(async () => {
    await closeTestPool();
});

it('lists a page of conversions, the newest first, and the listings of one', async () => {
    await withTestTransaction(async (tx) => {
        await tx.delete(accommodationConversions);
        const owner = await seedOwner({ db: tx });
        const { ownerId } = owner;
        await tx.update(users).set({ displayName: 'Ana' }).where(eq(users.id, ownerId));
        const ids: string[] = [];
        for (const name of ['Beta', 'Alfa', 'Gama']) {
            const id = await seedListing({ db: tx, owner, family: 'SINGLE' });
            await tx.update(accommodations).set({ name }).where(eq(accommodations.id, id));
            ids.push(id);
        }
        const [beta, alfa, gama] = ids as [string, string, string];
        const open = async (target: string, day: number, status: 'SENT' | 'APPLIED') => {
            const [row] = await tx
                .insert(accommodationConversions)
                .values({
                    kind: 'MERGE',
                    targetFamily: 'COMPLEX',
                    ownerId,
                    targetAccommodationId: target,
                    status,
                    plan: { secret: true },
                    snapshot: { secret: true },
                    createdAt: new Date(Date.UTC(2026, 0, day))
                })
                .returning({ id: accommodationConversions.id });
            return row?.id ?? '';
        };
        const older = await open(beta, 1, 'SENT');
        const newer = await open(gama, 2, 'APPLIED');
        await tx.insert(accommodationConversionSources).values([
            { conversionId: older, accommodationId: beta, isOpen: true },
            { conversionId: older, accommodationId: alfa, isOpen: true },
            { conversionId: newer, accommodationId: gama, isOpen: false }
        ]);

        const page = (input: { page: number; pageSize: number; status?: 'SENT' }) =>
            accommodationConversionModel.listPage(input, tx);

        const all = await page({ page: 1, pageSize: 10 });
        expect(all.total).toBe(2);
        expect(all.items.map(({ id, listingCount }) => ({ id, listingCount }))).toEqual([
            { id: newer, listingCount: 1 },
            { id: older, listingCount: 2 }
        ]);
        expect(all.items[1]).toMatchObject({ targetName: 'Beta', ownerName: 'Ana' });
        expect(JSON.stringify(all.items)).not.toContain('secret');
        expect((await page({ page: 2, pageSize: 1 })).items.map(({ id }) => id)).toEqual([older]);
        expect(await page({ page: 1, pageSize: 10, status: 'SENT' })).toMatchObject({
            total: 1,
            items: [{ id: older }]
        });

        // A listing a merge deleted is still one of the conversion.
        await accommodationConversionModel.retireSource(
            { accommodationId: alfa, retiredById: ownerId, retiredAt: new Date() },
            tx
        );
        expect(await accommodationConversionModel.listListings(older, tx)).toEqual([
            expect.objectContaining({ id: alfa, name: 'Alfa', slug: `merged-${alfa}` }),
            expect.objectContaining({ id: beta, name: 'Beta', family: 'SINGLE' })
        ]);
    });
});
