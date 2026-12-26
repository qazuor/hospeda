/**
 * HOS-3884 (F1.12): the admin panel saves amenities and features of a venue as
 * the junction write keys (`amenityIds` / `featureIds`) — an exact replacement
 * of the set. Three consequences are driven end to end against the real app:
 *
 *  1. adding ids persists them and they come back on the admin read (F1.11
 *     read-back);
 *  2. removing one id persists the smaller set;
 *  3. saving ANOTHER field without `amenityIds` leaves the stored set intact —
 *     an omitted key must never be read as "replace with nothing".
 *
 * A final case clears the set explicitly with `[]`, and a sibling case proves
 * the feature set follows the same contract.
 */
import { amenities, features, getDb, sql } from '@repo/db';
import {
    AmenitiesTypeEnum,
    FeatureCategoryEnum,
    PermissionEnum,
    PublicationStatusEnum,
    RoleEnum,
    VerticalEnum
} from '@repo/schemas';
import {
    _resetRevalidationService,
    getRevalidationService,
    initializeRevalidationService
} from '@repo/service-core';
import type { MockInstance } from 'vitest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    actorHeaders,
    createOwner,
    createTrial,
    createVerticalDestination,
    createVerticalListing,
    readResponse
} from './publication-routes.helpers';

const app = initApp();

/** Owner whose venue carries the relations; cleaned up after each test. */
const owners: string[] = [];
/** Catalog rows this file inserted (amenities + features). */
const insertedCatalogIds: string[] = [];

let scheduleSpy: MockInstance<(event: unknown, reason?: string) => void>;

function adminHeaders(ownerId: string): Record<string, string> {
    return actorHeaders({
        id: ownerId,
        role: RoleEnum.ADMIN,
        permissions: [
            PermissionEnum.ACCESS_PANEL_ADMIN,
            PermissionEnum.VENUE_VIEW_ALL,
            PermissionEnum.VENUE_EDIT_ALL
        ]
    });
}

async function seedAmenity(slug: string): Promise<string> {
    const [row] = await getDb()
        .insert(amenities)
        .values({
            slug,
            type: AmenitiesTypeEnum.SERVICES,
            applicableVerticals: ['accommodation', 'venue', 'experience']
        })
        .returning({ id: amenities.id });
    if (!row) throw new Error('Expected amenity fixture');
    insertedCatalogIds.push(row.id);
    return row.id;
}

async function seedFeature(slug: string): Promise<string> {
    const [row] = await getDb()
        .insert(features)
        .values({
            slug,
            category: FeatureCategoryEnum.LOCATION,
            applicableVerticals: ['accommodation', 'venue', 'experience']
        })
        .returning({ id: features.id });
    if (!row) throw new Error('Expected feature fixture');
    insertedCatalogIds.push(row.id);
    return row.id;
}

async function seedVenueWithRelations(): Promise<{ venueId: string; ownerId: string }> {
    const owner = await createOwner();
    owners.push(owner.id);
    const destinationId = await createVerticalDestination();
    const venueId = await createVerticalListing({
        vertical: VerticalEnum.VENUE,
        ownerId: owner.id,
        destinationId,
        status: PublicationStatusEnum.DRAFT,
        complete: false
    });
    await createTrial({ userId: owner.id, vertical: VerticalEnum.VENUE, status: 'TRIAL_ACTIVE' });
    return { venueId, ownerId: owner.id };
}

/** Re-reads the venue through the admin detail route (the F1.11 read-back). */
async function readVenue(
    venueId: string,
    ownerId: string
): Promise<{
    readonly status: number;
    readonly amenityIds: readonly string[];
    readonly featureIds: readonly string[];
}> {
    const response = await readResponse(
        await app.request(`/api/v1/admin/venues/${venueId}`, {
            headers: adminHeaders(ownerId)
        })
    );
    return {
        status: response.status,
        amenityIds: [...(response.body.data?.amenityIds ?? [])].sort(),
        featureIds: [...(response.body.data?.featureIds ?? [])].sort()
    };
}

async function putVenue(
    venueId: string,
    ownerId: string,
    body: Record<string, unknown>
): Promise<number> {
    const response = await readResponse(
        await app.request(`/api/v1/admin/venues/${venueId}`, {
            method: 'PUT',
            headers: adminHeaders(ownerId),
            body: JSON.stringify(body)
        })
    );
    return response.status;
}

beforeAll(async () => {
    process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
    await testDb.setup();
    validateApiEnv();
    initializeRevalidationService({ nodeEnv: 'test', siteUrl: 'http://localhost:4321' });
    const service = getRevalidationService();
    if (!service) throw new Error('Revalidation service was not initialized');
    scheduleSpy = vi.spyOn(service, 'scheduleRevalidation').mockImplementation(() => undefined);
});

beforeEach(() => {
    scheduleSpy.mockClear();
});

afterEach(async () => {
    for (const ownerId of owners.splice(0)) {
        await getDb().execute(
            sql`DELETE FROM email_outbox WHERE recipient_user_id = ${ownerId}::uuid`
        );
        await getDb().execute(sql`DELETE FROM venues WHERE owner_id = ${ownerId}::uuid`);
    }
});

afterAll(async () => {
    scheduleSpy.mockRestore();
    _resetRevalidationService();
    if (insertedCatalogIds.length > 0) {
        await getDb().execute(
            sql`DELETE FROM amenities WHERE id = ANY(${sql.raw(
                `ARRAY[${insertedCatalogIds.map((id) => `'${id}'::uuid`).join(',')}]::uuid[]`
            )})`
        );
        await getDb().execute(
            sql`DELETE FROM features WHERE id = ANY(${sql.raw(
                `ARRAY[${insertedCatalogIds.map((id) => `'${id}'::uuid`).join(',')}]::uuid[]`
            )})`
        );
    }
    await testDb.teardown();
});

describe('HOS-3884 admin venue amenity round trip', () => {
    it('adds, removes, keeps on an unrelated save and clears the amenity set', async () => {
        // Arrange — three amenities in the catalog and a venue without any.
        const idA = await seedAmenity(`hos3884-a-${crypto.randomUUID().slice(0, 8)}`);
        const idB = await seedAmenity(`hos3884-b-${crypto.randomUUID().slice(0, 8)}`);
        const idC = await seedAmenity(`hos3884-c-${crypto.randomUUID().slice(0, 8)}`);
        const { venueId, ownerId } = await seedVenueWithRelations();

        // 1. Adding the three persists them and the read-back returns them.
        expect(await putVenue(venueId, ownerId, { amenityIds: [idA, idB, idC] })).toBe(200);
        const afterAdd = await readVenue(venueId, ownerId);
        expect(afterAdd.status).toBe(200);
        expect(afterAdd.amenityIds).toEqual([...[idA, idB, idC]].sort());

        // 2. Removing one replaces the set with the remaining two.
        expect(await putVenue(venueId, ownerId, { amenityIds: [idA, idC] })).toBe(200);
        const afterRemove = await readVenue(venueId, ownerId);
        expect(afterRemove.status).toBe(200);
        expect(afterRemove.amenityIds).toEqual([...[idA, idC]].sort());

        // 3. THE HOS-3884 TRAP: saving another field WITHOUT amenityIds must
        //    not touch the stored set. The editor card preloads the ids
        //    (F1.11), so the diff omits the key; an omission is not "clear".
        expect(await putVenue(venueId, ownerId, { name: 'Nuevo nombre del local' })).toBe(200);
        const afterRename = await readVenue(venueId, ownerId);
        expect(afterRename.status).toBe(200);
        expect(afterRename.amenityIds).toEqual([...[idA, idC]].sort());

        // 4. Clearing is explicit: an empty array empties the set.
        expect(await putVenue(venueId, ownerId, { amenityIds: [] })).toBe(200);
        const afterClear = await readVenue(venueId, ownerId);
        expect(afterClear.status).toBe(200);
        expect(afterClear.amenityIds).toEqual([]);
    });

    it('replaces the feature set the same way it replaces amenities', async () => {
        const idA = await seedFeature(`hos3884-f1-${crypto.randomUUID().slice(0, 8)}`);
        const idB = await seedFeature(`hos3884-f2-${crypto.randomUUID().slice(0, 8)}`);
        const { venueId, ownerId } = await seedVenueWithRelations();

        expect(await putVenue(venueId, ownerId, { featureIds: [idA, idB] })).toBe(200);
        const read = await readVenue(venueId, ownerId);
        expect(read.status).toBe(200);
        expect(read.featureIds).toEqual([...[idA, idB]].sort());
    });
});
