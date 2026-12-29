import {
    accommodations,
    eq,
    fixRequests,
    getDb,
    inArray,
    locationExceptionRequests,
    venues
} from '@repo/db';
import { PermissionEnum as P, PublicationStatusEnum, VerticalEnum } from '@repo/schemas';
import { expect, it } from 'vitest';
import { seedPublicAccommodation } from '../helpers/seed-public-accommodation';
import {
    createOwner,
    createVerticalDestination,
    createVerticalListing
} from '../listing-publication/publication-routes.helpers';
import { setupPendingQueueApi } from './queue-test-helpers';

const api = setupPendingQueueApi([P.LISTING_MODERATE, P.LISTING_LOCATION_EXCEPTION_MANAGE]);

it('counts only open owner-reported fixes and matches the filtered list', async () => {
    const path = 'listing-fix-requests?ownerReported=yes';
    const baseline = await api.total(path);
    const db = getDb();
    const first = await seedPublicAccommodation();
    const second = await seedPublicAccommodation();
    const oldestAt = new Date('1900-01-02T00:00:00Z');
    const rows = await db
        .insert(fixRequests)
        .values(
            [first, second].map((listing, i) => ({
                entityId: listing.id,
                entityType: VerticalEnum.ACCOMMODATION as const,
                openedById: listing.ownerId,
                reason: 'Pending work fixture',
                openedAt: new Date('1900-01-01T00:00:00Z'),
                ownerReportedFixedAt: i === 0 ? oldestAt : null
            }))
        )
        .returning();
    const own = inArray(
        fixRequests.id,
        rows.map(({ id }) => id)
    );
    try {
        const total = await api.total(path);
        expect(total - baseline).toBe(1);
        expect(await api.read()).toContainEqual({
            key: 'fixRequests',
            status: 'ok',
            count: total,
            oldestAt: oldestAt.toISOString()
        });
        expect(await db.select().from(fixRequests).where(own)).toEqual(
            expect.arrayContaining(rows)
        );
    } finally {
        await db.delete(fixRequests).where(own);
    }
});

it('counts repeated addresses as groups, not listings, across the report sections', async () => {
    const total = async () =>
        (await api.total('accommodations/location-duplicates')) +
        (await api.total('venues/location-duplicates'));
    const baseline = await total();
    const db = getDb();
    const listings = await Promise.all(Array.from({ length: 3 }, () => seedPublicAccommodation()));
    const own = inArray(
        accommodations.id,
        listings.map(({ id }) => id)
    );
    const key = `pending-work-${crypto.randomUUID()}`;
    try {
        await db.update(accommodations).set({ locationKey: key }).where(own);
        const before = await db.select().from(accommodations).where(own);
        const reported = await total();
        expect(reported - baseline).toBe(1);
        expect(await api.read()).toContainEqual({
            key: 'locationDuplicates',
            status: 'ok',
            count: reported,
            oldestAt: null
        });
        expect(await db.select().from(accommodations).where(own)).toEqual(
            expect.arrayContaining(before)
        );
    } finally {
        for (const { id } of listings)
            await db
                .update(accommodations)
                .set({ locationKey: null })
                .where(eq(accommodations.id, id));
    }
});

it.each([
    {
        key: 'accommodationLocationExceptions',
        path: 'accommodations',
        vertical: VerticalEnum.ACCOMMODATION,
        table: accommodations,
        seed: async () => (await seedPublicAccommodation()).id
    },
    {
        key: 'venueLocationExceptions',
        path: 'venues',
        vertical: VerticalEnum.VENUE,
        table: venues,
        seed: async () =>
            createVerticalListing({
                vertical: VerticalEnum.VENUE,
                ownerId: (await createOwner()).id,
                destinationId: await createVerticalDestination(),
                status: PublicationStatusEnum.DRAFT
            })
    }
] as const)('$key matches its list and skips requests about a former address', async (queue) => {
    const path = `${queue.path}/location-exception-requests`;
    const baseline = await api.total(path);
    const others = async () =>
        (await api.read()).filter(
            ({ key }) => key.endsWith('LocationExceptions') && key !== queue.key
        );
    const untouched = await others();
    const db = getDb();
    const [current, moved, moving, decided] = [
        await queue.seed(),
        await queue.seed(),
        await queue.seed(),
        await queue.seed()
    ];
    const ids = [current, moved, moving, decided];
    const key = `pending-work-${crypto.randomUUID()}`;
    const oldestAt = new Date('1900-01-02T00:00:00Z');
    const request = {
        entityType: queue.vertical,
        locationKey: key,
        reason: 'Pending work fixture',
        requestedAt: oldestAt
    };
    const own = inArray(locationExceptionRequests.entityId, ids);
    try {
        await db
            .update(queue.table)
            .set({ locationKey: key })
            .where(inArray(queue.table.id, [current, decided]));
        await db
            .update(queue.table)
            .set({ locationKey: 'elsewhere' })
            .where(eq(queue.table.id, moved));
        await db.insert(locationExceptionRequests).values([
            { ...request, entityId: current },
            // Older than the rest: it would also move `oldestAt` if it were counted.
            { ...request, entityId: moved, requestedAt: new Date('1900-01-01T00:00:00Z') },
            {
                ...request,
                entityId: moving,
                targetLocation: { street: 'Mitre', number: '10' },
                requestedAt: new Date('1900-01-03T00:00:00Z')
            },
            { ...request, entityId: decided, status: 'REJECTED' }
        ]);
        const total = await api.total(path);
        expect(total - baseline).toBe(2);
        expect(await api.read()).toContainEqual({
            key: queue.key,
            status: 'ok',
            count: total,
            oldestAt: oldestAt.toISOString()
        });
        expect(await others()).toEqual(untouched);
    } finally {
        await db.delete(locationExceptionRequests).where(own);
        await db.update(queue.table).set({ locationKey: null }).where(inArray(queue.table.id, ids));
    }
});

it('omits each listing queue when its permission is missing', async () => {
    expect(
        (await api.read([P.LISTING_LOCATION_EXCEPTION_MANAGE])).map(({ key }) => key)
    ).not.toContain('fixRequests');
    const keys = (await api.read([P.LISTING_MODERATE])).map(({ key }) => key);
    expect(keys).not.toContain('locationDuplicates');
    expect(keys).not.toContain('accommodationLocationExceptions');
    expect(keys).not.toContain('venueLocationExceptions');
});
