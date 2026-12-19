/**
 * Integration test: the `ancestorId` subtree filter (HOS-3154).
 *
 * Accommodations and event locations hang from CITIES, so a department page
 * that filtered by its own id listed nothing. `buildDestinationSubtreeCondition`
 * restricts a destination-id column to every live destination below an
 * ancestor (the ancestor included), resolved in the same statement through
 * `destinations.path_ids`. This suite builds a small real tree and checks:
 *
 * - `AccommodationModel.search`, `.countByFilters` and `.searchWithRelations`
 *   (the relational-query path, where Drizzle re-aliases column refs) return
 *   the subtree's rows and nothing outside it;
 * - the other filters (here `publishedOnly`) still apply on top of it;
 * - `destinationId` + `ancestorId` together are their intersection;
 * - a soft-deleted city drops out of its department's subtree;
 * - the same predicate over `event_locations.destination_id` (what
 *   `EventService` resolves event locations with) selects the subtree's locations;
 * - the subtree is the PUBLIC one: a deleted or non-public ancestor yields
 *   nothing, a non-public city drops out, and a city under a non-public
 *   department is not reached through the province either.
 *
 * Every row lives inside `withTestTransaction`, which rolls back.
 */
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { AccommodationModel } from '../../src/models/accommodation/accommodation.model.ts';
import { buildDestinationSubtreeCondition } from '../../src/models/destination/destination-subtree.ts';
import { accommodations, destinations, eventLocations, users } from '../../src/schemas/index.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { closeTestPool, testData, withTestTransaction } from './helpers.ts';

afterAll(async () => {
    await closeTestPool();
});

interface SeededTree {
    readonly provinceId: string;
    readonly departmentId: string;
    readonly cityAId: string;
    readonly cityBId: string;
    readonly otherCityId: string;
    readonly accommodationIdByKey: ReadonlyMap<string, string>;
    readonly locationIdByKey: ReadonlyMap<string, string>;
}

/** A seeded destination that clears the public floor (the factory leaves moderation PENDING). */
function publicDestination(
    overrides: Parameters<typeof testData.destination>[0]
): ReturnType<typeof testData.destination> {
    return testData.destination({
        visibility: 'PUBLIC',
        lifecycleState: 'ACTIVE',
        moderationState: 'APPROVED',
        ...overrides
    });
}

/**
 * Province > { Department > { City A, City B }, Other city }.
 * One PUBLISHED listing in the department itself, City A, City B and the other
 * city, plus a DRAFT one in City A. One event location per city.
 */
async function seedTree(tx: DrizzleClient): Promise<SeededTree> {
    const uid = crypto.randomUUID().slice(0, 8);
    const [owner] = await tx
        .insert(users)
        .values(testData.user({ role: 'HOST' }))
        .returning();
    if (!owner) throw new Error('Failed to insert owner');

    const provinceId = crypto.randomUUID();
    const departmentId = crypto.randomUUID();
    const cityAId = crypto.randomUUID();
    const cityBId = crypto.randomUUID();
    const otherCityId = crypto.randomUUID();
    // `path_ids` lists the ANCESTORS only (root first), never the row itself.
    await tx.insert(destinations).values([
        publicDestination({
            id: provinceId,
            destinationType: 'PROVINCE',
            level: 2,
            path: `/t-${uid}`,
            pathIds: '',
            slug: `t-prov-${uid}`
        }),
        publicDestination({
            id: departmentId,
            destinationType: 'DEPARTMENT',
            level: 3,
            path: `/t-${uid}/dep`,
            pathIds: provinceId,
            slug: `t-dep-${uid}`
        }),
        publicDestination({
            id: cityAId,
            level: 4,
            path: `/t-${uid}/dep/a`,
            pathIds: `${provinceId}/${departmentId}`,
            slug: `t-city-a-${uid}`
        }),
        publicDestination({
            id: cityBId,
            level: 4,
            path: `/t-${uid}/dep/b`,
            pathIds: `${provinceId}/${departmentId}`,
            slug: `t-city-b-${uid}`
        }),
        publicDestination({
            id: otherCityId,
            level: 3,
            path: `/t-${uid}/other`,
            pathIds: provinceId,
            slug: `t-city-other-${uid}`
        })
    ]);

    const listings = [
        { key: 'department', destinationId: departmentId, status: 'PUBLISHED' },
        { key: 'city-a', destinationId: cityAId, status: 'PUBLISHED' },
        { key: 'city-a-draft', destinationId: cityAId, status: 'DRAFT' },
        { key: 'city-b', destinationId: cityBId, status: 'PUBLISHED' },
        { key: 'other', destinationId: otherCityId, status: 'PUBLISHED' }
    ] as const;
    const accRows = await tx
        .insert(accommodations)
        .values(
            listings.map((listing) => ({
                publicationStatus: listing.status,
                inactiveSince: new Date(),
                deadlinesVersion: 1,
                ownerId: owner.id,
                destinationId: listing.destinationId,
                slug: `hos3154-${listing.key}-${uid}`,
                name: `HOS-3154 ${listing.key}`,
                summary: 'Listing inserted for the ancestorId subtree filter test.',
                type: 'HOUSE' as const,
                description: 'Listing inserted for the HOS-3154 ancestorId subtree filter test.'
            }))
        )
        .returning({ id: accommodations.id, slug: accommodations.slug });

    const locationKeys = [
        { key: 'city-a', destinationId: cityAId },
        { key: 'city-b', destinationId: cityBId },
        { key: 'other', destinationId: otherCityId }
    ] as const;
    const locRows = await tx
        .insert(eventLocations)
        .values(
            locationKeys.map((location) => ({
                slug: `hos3154-loc-${location.key}-${uid}`,
                destinationId: location.destinationId
            }))
        )
        .returning({ id: eventLocations.id, slug: eventLocations.slug });

    const keyOf = (slug: string, prefix: string): string =>
        slug.slice(prefix.length, slug.length - uid.length - 1);
    return {
        provinceId,
        departmentId,
        cityAId,
        cityBId,
        otherCityId,
        accommodationIdByKey: new Map(accRows.map((row) => [keyOf(row.slug, 'hos3154-'), row.id])),
        locationIdByKey: new Map(locRows.map((row) => [keyOf(row.slug, 'hos3154-loc-'), row.id]))
    };
}

/** The seeded accommodation ids for the given keys. */
function idsOf(tree: SeededTree, keys: readonly string[]): Set<string> {
    return new Set(keys.map((key) => tree.accommodationIdByKey.get(key) as string));
}

describe('ancestorId subtree filter (HOS-3154)', () => {
    it('search() returns the published listings of the department and its cities only', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange
            const tree = await seedTree(tx);
            const model = new AccommodationModel();

            // Act
            const result = await model.search(
                { ancestorId: tree.departmentId, publishedOnly: true, pageSize: 50 },
                tx
            );

            // Assert
            expect(new Set(result.items.map((item) => item.id))).toEqual(
                idsOf(tree, ['department', 'city-a', 'city-b'])
            );
            expect(result.total).toBe(3);
        });
    });

    it('countByFilters() and searchWithRelations() agree with search()', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange
            const tree = await seedTree(tx);
            const model = new AccommodationModel();
            const params = { ancestorId: tree.departmentId, publishedOnly: true, pageSize: 50 };

            // Act
            const counted = await model.countByFilters(params, tx);
            const withRelations = await model.searchWithRelations(params, tx);

            // Assert
            expect(counted.count).toBe(3);
            expect(new Set(withRelations.items.map((item) => item.id))).toEqual(
                idsOf(tree, ['department', 'city-a', 'city-b'])
            );
        });
    });

    it('a city ancestor reaches only its own listings, the draft included without publishedOnly', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange
            const tree = await seedTree(tx);
            const model = new AccommodationModel();

            // Act
            const result = await model.search({ ancestorId: tree.cityAId, pageSize: 50 }, tx);

            // Assert
            expect(new Set(result.items.map((item) => item.id))).toEqual(
                idsOf(tree, ['city-a', 'city-a-draft'])
            );
        });
    });

    it('destinationId + ancestorId is their intersection', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange
            const tree = await seedTree(tx);
            const model = new AccommodationModel();

            // Act
            const inside = await model.search(
                {
                    ancestorId: tree.departmentId,
                    destinationId: tree.cityBId,
                    publishedOnly: true
                },
                tx
            );
            const outside = await model.search(
                {
                    ancestorId: tree.departmentId,
                    destinationId: tree.otherCityId,
                    publishedOnly: true
                },
                tx
            );

            // Assert
            expect(new Set(inside.items.map((item) => item.id))).toEqual(idsOf(tree, ['city-b']));
            expect(outside.total).toBe(0);
        });
    });

    it('a soft-deleted city drops out of its department subtree', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange
            const tree = await seedTree(tx);
            await tx
                .update(destinations)
                .set({ deletedAt: new Date() })
                .where(inArray(destinations.id, [tree.cityBId]));
            const model = new AccommodationModel();

            // Act
            const result = await model.search(
                { ancestorId: tree.departmentId, publishedOnly: true, pageSize: 50 },
                tx
            );

            // Assert
            expect(new Set(result.items.map((item) => item.id))).toEqual(
                idsOf(tree, ['department', 'city-a'])
            );
        });
    });

    it('selects the event locations of the subtree (the EventService resolution)', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange
            const tree = await seedTree(tx);
            const seededIds = [...tree.locationIdByKey.values()];

            // Act
            const rows = await tx
                .select({ id: eventLocations.id })
                .from(eventLocations)
                .where(
                    and(
                        inArray(eventLocations.id, seededIds),
                        buildDestinationSubtreeCondition({
                            column: eventLocations.destinationId,
                            ancestorId: tree.departmentId
                        })
                    )
                );

            // Assert
            expect(new Set(rows.map((row) => row.id))).toEqual(
                new Set([tree.locationIdByKey.get('city-a'), tree.locationIdByKey.get('city-b')])
            );
        });
    });

    it('a soft-deleted ancestor yields an empty subtree', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange
            const tree = await seedTree(tx);
            await tx
                .update(destinations)
                .set({ deletedAt: new Date() })
                .where(eq(destinations.id, tree.departmentId));
            const model = new AccommodationModel();

            // Act
            const result = await model.search(
                { ancestorId: tree.departmentId, publishedOnly: true, pageSize: 50 },
                tx
            );

            // Assert
            expect(result.total).toBe(0);
        });
    });

    it.each([
        { visibility: 'PRIVATE' as const },
        { lifecycleState: 'DRAFT' as const },
        { moderationState: 'PENDING' as const }
    ])('a non-public city (%j) drops out of the subtree', async (hidden) => {
        await withTestTransaction(async (tx) => {
            // Arrange
            const tree = await seedTree(tx);
            await tx.update(destinations).set(hidden).where(eq(destinations.id, tree.cityBId));
            const model = new AccommodationModel();

            // Act
            const result = await model.search(
                { ancestorId: tree.departmentId, publishedOnly: true, pageSize: 50 },
                tx
            );

            // Assert
            expect(new Set(result.items.map((item) => item.id))).toEqual(
                idsOf(tree, ['department', 'city-a'])
            );
        });
    });

    it('a non-public ancestor yields an empty subtree', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange
            const tree = await seedTree(tx);
            await tx
                .update(destinations)
                .set({ visibility: 'PRIVATE' })
                .where(eq(destinations.id, tree.departmentId));
            const model = new AccommodationModel();

            // Act
            const result = await model.search(
                { ancestorId: tree.departmentId, publishedOnly: true, pageSize: 50 },
                tx
            );

            // Assert
            expect(result.total).toBe(0);
        });
    });

    it('from the province: the whole public tree, and nothing under a hidden department', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange
            const tree = await seedTree(tx);
            const model = new AccommodationModel();
            const params = { ancestorId: tree.provinceId, publishedOnly: true, pageSize: 50 };
            const before = await model.search(params, tx);
            await tx
                .update(destinations)
                .set({ moderationState: 'PENDING' })
                .where(eq(destinations.id, tree.departmentId));

            // Act
            const after = await model.search(params, tx);

            // Assert
            expect(new Set(before.items.map((item) => item.id))).toEqual(
                idsOf(tree, ['department', 'city-a', 'city-b', 'other'])
            );
            // City A and B are public themselves, but the path to them goes
            // through the hidden department.
            expect(new Set(after.items.map((item) => item.id))).toEqual(idsOf(tree, ['other']));
        });
    });
});
