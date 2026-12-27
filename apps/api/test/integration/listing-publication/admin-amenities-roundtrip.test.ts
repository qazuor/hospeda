/**
 * HOS-3884 (F1.12): the admin panel saves amenities and features of venues AND
 * experiences as the junction write keys (`amenityIds` / `featureIds`) — an
 * exact replacement of the set. Every case below is driven end to end against
 * the real app, acting as an ADMIN OPERATOR on a listing the actor does NOT
 * own (the support edit of somebody else's card, action 15):
 *
 *  1. adding ids persists them and they come back on the admin read (F1.11
 *     read-back);
 *  2. removing one id persists the smaller set;
 *  3. saving ANOTHER field without `amenityIds` / `featureIds` leaves the
 *     stored set intact — an omitted key must never be read as "replace with
 *     nothing";
 *  4. clearing is explicit: an empty array empties the set.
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

/** The listing verticals with an amenities/features catalog (HOS-3884). */
type RoundtripVertical = typeof VerticalEnum.VENUE | typeof VerticalEnum.EXPERIENCE;

/** The two verticals the listing operational section drives (HOS-3884). */
const VERTICALS: ReadonlyArray<{
    readonly vertical: RoundtripVertical;
    readonly viewAll: PermissionEnum;
    readonly editAll: PermissionEnum;
    readonly label: string;
}> = [
    {
        vertical: VerticalEnum.VENUE,
        viewAll: PermissionEnum.VENUE_VIEW_ALL,
        editAll: PermissionEnum.VENUE_EDIT_ALL,
        label: 'venue'
    },
    {
        vertical: VerticalEnum.EXPERIENCE,
        viewAll: PermissionEnum.EXPERIENCE_VIEW_ALL,
        editAll: PermissionEnum.EXPERIENCE_EDIT_ALL,
        label: 'experience'
    }
];

/** Users whose fixtures this file created (owners and operators); cleaned up after each test. */
const createdUserIds: string[] = [];
/** Catalog rows this file inserted (amenities + features). */
const insertedCatalogIds: string[] = [];

let scheduleSpy: MockInstance<(event: unknown, reason?: string) => void>;

function adminBasePath(vertical: RoundtripVertical): string {
    return vertical === VerticalEnum.VENUE ? '/api/v1/admin/venues' : '/api/v1/admin/experiences';
}

/**
 * Headers of an ADMIN OPERATOR editing a listing the actor does not own: the
 * actor id is the operator's, never the listing owner's. The operator carries
 * the same gates a seeded ADMIN has, including `LISTING_FOREIGN_CONTENT_EDIT`
 * (the ACC_15 foreign-edit permission the listing-access chain checks before
 * touching somebody else's card).
 */
function adminOperatorHeaders(
    operatorId: string,
    vertical: RoundtripVertical
): Record<string, string> {
    const gate = VERTICALS.find((entry) => entry.vertical === vertical);
    if (!gate) throw new Error(`No permission gates configured for vertical ${vertical}`);
    return actorHeaders({
        id: operatorId,
        role: RoleEnum.ADMIN,
        permissions: [
            PermissionEnum.ACCESS_PANEL_ADMIN,
            PermissionEnum.LISTING_FOREIGN_CONTENT_EDIT,
            gate.viewAll,
            gate.editAll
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

/**
 * A listing of the given vertical owned by one user, edited by another: the
 * owner holds the relations, the operator holds only the admin gates.
 */
async function seedListingWithRelations(
    vertical: RoundtripVertical
): Promise<{ listingId: string; ownerId: string; operatorId: string }> {
    const owner = await createOwner();
    const operator = await createOwner();
    createdUserIds.push(owner.id, operator.id);
    const destinationId = await createVerticalDestination();
    const listingId = await createVerticalListing({
        vertical,
        ownerId: owner.id,
        destinationId,
        status: PublicationStatusEnum.DRAFT,
        complete: false
    });
    await createTrial({ userId: owner.id, vertical, status: 'TRIAL_ACTIVE' });
    return { listingId, ownerId: owner.id, operatorId: operator.id };
}

/** Re-reads the listing through the admin detail route (the F1.11 read-back). */
async function readListing(
    vertical: RoundtripVertical,
    listingId: string,
    operatorId: string
): Promise<{
    readonly status: number;
    readonly amenityIds: readonly string[];
    readonly featureIds: readonly string[];
}> {
    const response = await readResponse(
        await app.request(`${adminBasePath(vertical)}/${listingId}`, {
            headers: adminOperatorHeaders(operatorId, vertical)
        })
    );
    return {
        status: response.status,
        amenityIds: [...(response.body.data?.amenityIds ?? [])].sort(),
        featureIds: [...(response.body.data?.featureIds ?? [])].sort()
    };
}

async function putListing(
    vertical: RoundtripVertical,
    listingId: string,
    operatorId: string,
    body: Record<string, unknown>
): Promise<number> {
    const response = await readResponse(
        await app.request(`${adminBasePath(vertical)}/${listingId}`, {
            method: 'PUT',
            headers: adminOperatorHeaders(operatorId, vertical),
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
    for (const userId of createdUserIds.splice(0)) {
        await getDb().execute(
            sql`DELETE FROM email_outbox WHERE recipient_user_id = ${userId}::uuid`
        );
        await getDb().execute(sql`DELETE FROM venues WHERE owner_id = ${userId}::uuid`);
        await getDb().execute(sql`DELETE FROM experiences WHERE owner_id = ${userId}::uuid`);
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

describe.each(
    VERTICALS
)("HOS-3884 admin $label amenity round trip (operator on somebody else's card)", ({ vertical }) => {
    it('adds, removes, keeps on an unrelated save and clears the amenity set', async () => {
        // Arrange — three amenities in the catalog and a listing without any.
        const idA = await seedAmenity(`hos3884-a-${crypto.randomUUID().slice(0, 8)}`);
        const idB = await seedAmenity(`hos3884-b-${crypto.randomUUID().slice(0, 8)}`);
        const idC = await seedAmenity(`hos3884-c-${crypto.randomUUID().slice(0, 8)}`);
        const { listingId, operatorId } = await seedListingWithRelations(vertical);

        // 1. Adding the three persists them and the read-back returns them.
        expect(
            await putListing(vertical, listingId, operatorId, { amenityIds: [idA, idB, idC] })
        ).toBe(200);
        const afterAdd = await readListing(vertical, listingId, operatorId);
        expect(afterAdd.status).toBe(200);
        expect(afterAdd.amenityIds).toEqual([...[idA, idB, idC]].sort());

        // 2. Removing one replaces the set with the remaining two.
        expect(await putListing(vertical, listingId, operatorId, { amenityIds: [idA, idC] })).toBe(
            200
        );
        const afterRemove = await readListing(vertical, listingId, operatorId);
        expect(afterRemove.status).toBe(200);
        expect(afterRemove.amenityIds).toEqual([...[idA, idC]].sort());

        // 3. THE HOS-3884 TRAP: saving another field WITHOUT amenityIds
        //    must not touch the stored set. The editor card preloads the
        //    ids (F1.11), so the diff omits the key; an omission is not
        //    "clear".
        expect(
            await putListing(vertical, listingId, operatorId, { name: 'Nuevo nombre de la ficha' })
        ).toBe(200);
        const afterRename = await readListing(vertical, listingId, operatorId);
        expect(afterRename.status).toBe(200);
        expect(afterRename.amenityIds).toEqual([...[idA, idC]].sort());

        // 4. Clearing is explicit: an empty array empties the set.
        expect(await putListing(vertical, listingId, operatorId, { amenityIds: [] })).toBe(200);
        const afterClear = await readListing(vertical, listingId, operatorId);
        expect(afterClear.status).toBe(200);
        expect(afterClear.amenityIds).toEqual([]);
    });

    it('adds, keeps on an unrelated save and clears the feature set', async () => {
        const idA = await seedFeature(`hos3884-f1-${crypto.randomUUID().slice(0, 8)}`);
        const idB = await seedFeature(`hos3884-f2-${crypto.randomUUID().slice(0, 8)}`);
        const { listingId, operatorId } = await seedListingWithRelations(vertical);

        expect(await putListing(vertical, listingId, operatorId, { featureIds: [idA, idB] })).toBe(
            200
        );
        const afterAdd = await readListing(vertical, listingId, operatorId);
        expect(afterAdd.status).toBe(200);
        expect(afterAdd.featureIds).toEqual([...[idA, idB]].sort());

        // Omitting featureIds on an unrelated save keeps the stored set.
        expect(
            await putListing(vertical, listingId, operatorId, { name: 'Nuevo nombre de la ficha' })
        ).toBe(200);
        const afterRename = await readListing(vertical, listingId, operatorId);
        expect(afterRename.status).toBe(200);
        expect(afterRename.featureIds).toEqual([...[idA, idB]].sort());

        // Clearing is explicit here too.
        expect(await putListing(vertical, listingId, operatorId, { featureIds: [] })).toBe(200);
        const afterClear = await readListing(vertical, listingId, operatorId);
        expect(afterClear.status).toBe(200);
        expect(afterClear.featureIds).toEqual([]);
    });
});
