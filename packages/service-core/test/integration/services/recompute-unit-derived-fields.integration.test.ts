/** The writer of the values a complex or hotel derives from its units, on a real DB (HOS-4478). */
import {
    accommodations,
    accommodationUnitGroups,
    accommodationUnits,
    type DrizzleClient,
    destinations,
    eq,
    users
} from '@repo/db';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { recomputeUnitDerivedFields } from '../../../src/services/accommodation-unit';
import { closeServiceTestPool, getServiceTestDb, seedAccommodation } from './helpers';

const POLICIES = { minNights: 3, paymentMethods: ['cash'] };

let ids: Awaited<ReturnType<typeof seedAccommodation>>;
let cheapId: string;
let dearId: string;

async function insertGroup(values: {
    readonly name: string;
    readonly priceMinor: number;
    readonly capacity: number;
}): Promise<string> {
    const db = getServiceTestDb();
    const { accommodationId } = ids;
    const [group] = await db
        .insert(accommodationUnitGroups)
        .values({ accommodationId, bedrooms: 1, bathrooms: 1, ...values })
        .returning();
    if (!group) throw new Error('No group');
    await db.insert(accommodationUnits).values({
        accommodationId,
        unitGroupId: group.id,
        name: values.name,
        status: 'PUBLISHED'
    });
    return group.id;
}

async function readListing(db: DrizzleClient = getServiceTestDb()) {
    const [row] = await db
        .select()
        .from(accommodations)
        .where(eq(accommodations.id, ids.accommodationId));
    if (!row) throw new Error('No listing');
    return row;
}

const recompute = (tx: DrizzleClient) =>
    recomputeUnitDerivedFields({
        accommodationId: ids.accommodationId,
        cause: 'COMPOSITION',
        tx
    });

const setPrice = (tx: DrizzleClient, groupId: string, priceMinor: number) =>
    tx
        .update(accommodationUnitGroups)
        .set({ priceMinor })
        .where(eq(accommodationUnitGroups.id, groupId));

beforeEach(async () => {
    const db = getServiceTestDb();
    ids = await seedAccommodation(db);
    await db
        .update(accommodations)
        .set({
            family: 'COMPLEX',
            unitNoun: 'CABIN',
            price: { price: 1, currency: 'USD', additionalFees: { cleaning: { price: 9 } } },
            extraInfo: { capacity: 99, beds: 99, aiAssistedFields: ['summary'], extraInfo: ['x'] },
            policies: POLICIES
        } as Partial<typeof accommodations.$inferInsert>)
        .where(eq(accommodations.id, ids.accommodationId));
    cheapId = await insertGroup({ name: 'Chica', priceMinor: 3_000_000, capacity: 2 });
    dearId = await insertGroup({ name: 'Grande', priceMinor: 7_000_000, capacity: 6 });
});

afterEach(async () => {
    const db = getServiceTestDb();
    await db.delete(accommodations).where(eq(accommodations.id, ids.accommodationId));
    await db.delete(destinations).where(eq(destinations.id, ids.destinationId));
    await db.delete(users).where(eq(users.id, ids.userId));
});

afterAll(async () => {
    await closeServiceTestPool();
});

describe('recomputeUnitDerivedFields', () => {
    it('replaces the price and the four keys, and keeps everything else', async () => {
        await getServiceTestDb().transaction(recompute);

        const listing = await readListing();
        // `toEqual` on the whole object: the old extra charges are gone.
        expect(listing.price).toEqual({ price: 30_000, currency: 'ARS' });
        expect(listing.extraInfo).toEqual({
            capacity: 6,
            bedrooms: 1,
            bathrooms: 1,
            aiAssistedFields: ['summary'],
            extraInfo: ['x']
        });
        expect(listing.policies).toEqual(POLICIES);
    });

    it('is visible inside the transaction that changed the price (AC-2.6)', async () => {
        await getServiceTestDb().transaction(async (tx) => {
            await setPrice(tx, cheapId, 2_500_000);
            await recompute(tx);
            expect((await readListing(tx)).price).toEqual({ price: 25_000, currency: 'ARS' });
        });
        expect((await readListing()).price).toEqual({ price: 25_000, currency: 'ARS' });
    });

    it('is undone when that transaction rolls back (AC-2.6)', async () => {
        const before = await readListing();
        const rolledBack = getServiceTestDb().transaction(async (tx) => {
            await setPrice(tx, cheapId, 2_500_000);
            await recompute(tx);
            throw new Error('rollback');
        });
        await expect(rolledBack).rejects.toThrow('rollback');
        expect(await readListing()).toEqual(before);
    });

    it('moves to the next cheapest when the cheapest unit goes out of service (AC-5.5)', async () => {
        await getServiceTestDb().transaction(async (tx) => {
            await tx
                .update(accommodationUnits)
                .set({ outOfService: true })
                .where(eq(accommodationUnits.unitGroupId, cheapId));
            await recompute(tx);
        });
        expect((await readListing()).price).toEqual({ price: 70_000, currency: 'ARS' });
    });

    it('clears the price and the four keys when no group counts', async () => {
        await getServiceTestDb().transaction(async (tx) => {
            await tx
                .update(accommodationUnits)
                .set({ status: 'DRAFT' })
                .where(eq(accommodationUnits.accommodationId, ids.accommodationId));
            await recompute(tx);
        });
        const listing = await readListing();
        expect(listing.price).toBeNull();
        expect(listing.extraInfo).toEqual({ aiAssistedFields: ['summary'], extraInfo: ['x'] });
    });

    it('does not touch the row when the values are already right', async () => {
        const db = getServiceTestDb();
        await db.transaction(recompute);
        const before = await readListing();
        await db.transaction(recompute);
        expect(await readListing()).toEqual(before);
    });

    it('ends with the right value when two changes run at once', async () => {
        const db = getServiceTestDb();
        let releaseFirst: () => void = () => undefined;
        const held = new Promise<void>((resolve) => {
            releaseFirst = resolve;
        });
        let markFirstDone: () => void = () => undefined;
        const firstDone = new Promise<void>((resolve) => {
            markFirstDone = resolve;
        });

        // The first raises the cheap group and holds the listing without committing.
        const first = db.transaction(async (tx) => {
            await setPrice(tx, cheapId, 9_000_000);
            await recompute(tx);
            markFirstDone();
            await held;
        });
        await firstDone;
        // The second lowers the dear group. Without the lock it still sees the cheap one at 30.000.
        const second = db.transaction(async (tx) => {
            await setPrice(tx, dearId, 5_000_000);
            await recompute(tx);
        });
        await new Promise((resolve) => setTimeout(resolve, 300));
        releaseFirst();
        await Promise.all([first, second]);

        expect((await readListing()).price).toEqual({ price: 50_000, currency: 'ARS' });
    });

    it('changes no column of a common listing', async () => {
        const db = getServiceTestDb();
        await db
            .update(accommodations)
            .set({ family: 'SINGLE', unitNoun: null })
            .where(eq(accommodations.id, ids.accommodationId));
        const before = await readListing();
        await db.transaction(recompute);
        expect(await readListing()).toEqual(before);
    });

    it('answers NOT_FOUND for a listing that does not exist', async () => {
        const missing = getServiceTestDb().transaction((tx) =>
            recomputeUnitDerivedFields({
                accommodationId: crypto.randomUUID(),
                cause: 'PRICE_EDIT',
                tx
            })
        );
        await expect(missing).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });
});
