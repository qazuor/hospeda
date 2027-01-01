/**
 * The team edits the units of any complex over the real routes of the panel (HOS-4051), with the
 * real plan catalog and a real database: what is saved, the record each change leaves (AC-19.2),
 * whose plan sets the maximums and what is refused. Permissions are in
 * `test/routes/accommodation/admin/units.test.ts`.
 */
import { randomUUID } from 'node:crypto';
import {
    accommodationMedia,
    accommodationOccupancy,
    accommodationUnitGroups,
    accommodationUnits,
    eq,
    getDb
} from '@repo/db';
import {
    LimitKeyEnum,
    OccupancySourceEnum,
    PermissionEnum,
    PublicationStatusEnum
} from '@repo/schemas';
import { _resetRevalidationService, initializeRevalidationService } from '@repo/service-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
    // Before any import: the environment is validated once.
    vi.stubEnv('HOSPEDA_ALLOW_MOCK_ACTOR', 'true');
    vi.stubEnv('HOSPEDA_CLOUDINARY_CLOUD_NAME', 'hospeda');
});
// Nothing is deleted outside: the photos of these tests exist only here.
vi.mock('../../../src/services/media', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    getMediaProvider: () => ({ delete: async () => undefined })
}));

import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    callTeam,
    photosOf,
    REASON,
    supportEditsOf,
    supportEmailsTo,
    uploadedTo,
    withCaps
} from './admin-unit-routes.helpers';
import {
    createListing,
    createOwner,
    createVerticalDestination,
    ensureAccommodationCatalog
} from './publication-routes.helpers';
import { type SeededUnits, seedUnits } from './unit-publication.helpers';
import { callAs, publishedOf } from './unit-visibility.helpers';

const app = initApp();
const NIGHT = '2099-01-10';
const purged = vi.fn();
let ownerId: string;
let teamId: string;
let seeded: SeededUnits;

beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
});
beforeEach(async () => {
    await testDb.clean();
    await ensureAccommodationCatalog();
    // Somebody of the team without any plan.
    teamId = (await createOwner()).id;
    ownerId = await withCaps({ units: 3, photos: 2 });
    seeded = await seedUnits({ ownerId, published: 2, drafts: 2, complete: true });
    purged.mockReset();
    _resetRevalidationService();
    const service = initializeRevalidationService({
        nodeEnv: 'test',
        siteUrl: 'http://localhost:4321'
    });
    vi.spyOn(service, 'scheduleRevalidation').mockImplementation(purged);
});
// The rows are committed, and the database is shared with the other suites of the worker.
afterEach(async () => {
    _resetRevalidationService();
    await testDb.clean();
});
afterAll(async () => testDb.teardown());

const team = (method: string, path: string, body?: unknown, listingId = seeded.listingId) =>
    callTeam(app, { teamId, method, path: `${listingId}/${path}`, body });
const edits = () => supportEditsOf(seeded.listingId);
const record = (...fields: string[]) => ({
    actorType: 'admin',
    actorId: teamId,
    reason: REASON,
    fields
});
const unitRow = async (id: string) =>
    (await getDb().select().from(accommodationUnits).where(eq(accommodationUnits.id, id)))[0];
const occupy = (unitId: string) =>
    getDb().insert(accommodationOccupancy).values({
        accommodationId: seeded.listingId,
        unitId,
        date: NIGHT,
        source: OccupancySourceEnum.AIRBNB,
        createdById: ownerId
    });

describe('a support edit (AC-19.2)', () => {
    it('saves the change, leaves its record once, tells the owner and refreshes the page', async () => {
        const [unitId = ''] = seeded.published;

        const { status, data } = await team('PATCH', `units/${unitId}`, {
            name: 'La del río',
            outOfService: true
        });

        expect(status).toBe(200);
        expect(data).toMatchObject({ id: unitId, outOfService: true });
        expect((await unitRow(unitId))?.name).toBe('La del río');
        expect(await edits()).toEqual([record('units')]);
        expect(await supportEmailsTo(ownerId)).toBe(1);
        expect(purged).toHaveBeenCalledTimes(1);

        // The same call the page of the owner makes refreshes the same.
        const [asked] = purged.mock.calls;
        purged.mockReset();
        await callAs(app, { id: ownerId }, 'PATCH', `${seeded.listingId}/units/${unitId}`, {
            outOfService: false
        });
        expect(purged.mock.calls).toEqual([asked]);
    });

    it('leaves exactly one record per change, in every family of routes', async () => {
        const { groupId, listingId, drafts } = seeded;
        const steps: [string, string, unknown, number][] = [
            ['PUT', 'unit-noun', { unitNoun: 'BUNGALOW' }, 200],
            [
                'POST',
                'unit-groups',
                {
                    name: 'Para 2',
                    saleMode: 'UNIT',
                    price: 100,
                    currency: 'ARS',
                    capacity: 2,
                    bedrooms: 1,
                    bathrooms: 1,
                    unitCount: 1
                },
                201
            ],
            ['PATCH', `unit-groups/${groupId}`, { version: 1, price: 50_000 }, 200],
            ['POST', `unit-groups/${groupId}/units`, { count: 1 }, 201],
            ['POST', 'units/visibility', { publish: drafts.slice(0, 1), hide: [] }, 200],
            ['PATCH', `units/${drafts[1]}`, { outOfService: true }, 200],
            ['DELETE', `units/${drafts[1]}`, undefined, 200],
            ['POST', 'common-areas', { kind: 'POOL', name: 'Pileta' }, 201],
            ['POST', `unit-groups/${groupId}/media`, { url: uploadedTo(listingId, 'nueva') }, 201]
        ];
        for (const [index, [method, path, body, expected]] of steps.entries()) {
            const { status, error } = await team(method, path, body);
            expect({ step: `${method} ${path}`, status, error }).toEqual({
                step: `${method} ${path}`,
                status: expected,
                error: undefined
            });
            expect(await edits()).toHaveLength(index + 1);
        }

        // The ones that name what the others created.
        const groups = await getDb()
            .select({ id: accommodationUnitGroups.id })
            .from(accommodationUnitGroups)
            .where(eq(accommodationUnitGroups.accommodationId, listingId));
        const newGroup = groups.find(({ id }) => id !== groupId)?.id ?? '';
        const { data } = await team('GET', 'common-areas');
        const [area] = data?.commonAreas as { id: string; name: string }[];
        expect(area?.name).toBe('Pileta');
        const photos = (await photosOf(groupId)).map(({ id }) => id).reverse();
        const last: [string, string, unknown][] = [
            ['PUT', 'unit-groups/order', { groupIds: [newGroup, groupId] }],
            ['PUT', `unit-groups/${groupId}/media/order`, { mediaIds: photos }],
            ['PATCH', `common-areas/${area?.id}`, { name: 'Piscina' }],
            ['DELETE', `common-areas/${area?.id}`, undefined],
            ['DELETE', `unit-groups/${newGroup}`, undefined]
        ];
        for (const [index, [method, path, body]] of last.entries()) {
            const { status, error } = await team(method, path, body);
            expect({ step: `${method} ${path}`, status, error }).toEqual({
                step: `${method} ${path}`,
                status: 200,
                error: undefined
            });
            expect(await edits()).toHaveLength(steps.length + index + 1);
        }

        expect((await photosOf(groupId)).map(({ id }) => id)).toEqual(photos);
        const read = await team('GET', `unit-groups/${groupId}/media`);
        expect((read.data?.media as { id: string }[]).map(({ id }) => id)).toEqual(photos);
        for (const edit of await edits())
            expect(edit).toMatchObject({ actorType: 'admin', actorId: teamId, reason: REASON });
    });

    it('leaves none when nothing was saved', async () => {
        const { groupId, published } = seeded;

        const stale = await team('PATCH', `unit-groups/${groupId}`, { version: 9, price: 1 });
        const nothingLeft = await team('POST', 'units/visibility', {
            publish: [],
            hide: published
        });
        const unknown = await team('PATCH', `units/${randomUUID()}`, { name: 'X' });

        expect([stale, nothingLeft, unknown].map(({ error }) => error?.code)).toEqual([
            'STALE_VERSION',
            'LAST_OPERATIVE_UNIT',
            'NOT_FOUND'
        ]);
        expect(await edits()).toEqual([]);
        expect(await supportEmailsTo(ownerId)).toBe(0);
        expect(purged).not.toHaveBeenCalled();
    });
});

describe('the maximums are the ones of the plan of the owner', () => {
    const publish = (ids: readonly string[]) =>
        team('POST', 'units/visibility', { publish: ids, hide: [] });
    const addPhoto = (name: string) =>
        team('POST', `unit-groups/${seeded.groupId}/media`, {
            url: uploadedTo(seeded.listingId, name)
        });
    const unitCap = { limitKey: LimitKeyEnum.MAX_COMPLEX_UNITS, maxAllowed: 3 };
    const photoCap = { limitKey: LimitKeyEnum.MAX_PHOTOS_PER_UNIT, maxAllowed: 2 };

    it.each([
        ['somebody of the team without a plan', undefined],
        ['somebody of the team with a bigger plan', { units: 50, photos: 50 }],
        ['somebody of the team with a smaller plan', { units: 1, photos: 1 }]
    ])('%s reaches them and does not go over', async (_name, caps) => {
        if (caps) teamId = await withCaps(caps);
        const [third = '', fourth = ''] = seeded.drafts;

        const within = await publish([third]);
        const over = await publish([fourth]);

        expect(within).toMatchObject({
            status: 200,
            data: { usage: { limitKey: LimitKeyEnum.MAX_COMPLEX_UNITS, published: 3, max: 3 } }
        });
        expect(over).toMatchObject({
            status: 403,
            error: { code: 'LIMIT_REACHED', details: unitCap }
        });
        expect(await publishedOf(seeded.listingId)).toHaveLength(3);
        expect((await team('GET', 'units')).data?.usage).toMatchObject({ published: 3, max: 3 });

        const second = await addPhoto('segunda');
        const extra = await addPhoto('tercera');

        expect(second.status).toBe(201);
        expect(extra).toMatchObject({
            status: 403,
            error: { code: 'LIMIT_REACHED', details: photoCap }
        });
        expect(await photosOf(seeded.groupId)).toHaveLength(2);
    });
});

describe('deleting with nights taken', () => {
    it.each([
        'units',
        'unit-groups'
    ] as const)('asks for the token on /%s, and deletes with it', async (family) => {
        // Published so that the listing keeps a unit in service once the group is gone.
        const other = await seedOtherGroup();
        const [unitId = ''] = seeded.published;
        await occupy(unitId);
        const path = family === 'units' ? `units/${unitId}` : `unit-groups/${seeded.groupId}`;

        const asked = await team('DELETE', path);

        expect(asked).toMatchObject({
            status: 409,
            error: {
                code: 'UNIT_HAS_FUTURE_OCCUPANCY',
                details: { total: 1, occupancyToken: expect.stringMatching(/^[0-9a-f]{64}$/) }
            }
        });
        expect((await unitRow(unitId))?.deletedAt).toBeNull();
        expect(await edits()).toEqual([]);

        const { occupancyToken } = asked.error?.details as { occupancyToken: string };
        const confirmed = await team('DELETE', `${path}?occupancyToken=${occupancyToken}`);

        expect(confirmed).toMatchObject({ status: 200, data: { deleted: true } });
        expect((await unitRow(unitId))?.deletedAt).not.toBeNull();
        expect((await unitRow(other))?.deletedAt).toBeNull();
        expect(await edits()).toHaveLength(1);
    });

    /** A second group with a published unit. */
    async function seedOtherGroup(): Promise<string> {
        const accommodationId = seeded.listingId;
        const [group] = await getDb()
            .insert(accommodationUnitGroups)
            .values({ accommodationId, name: 'Para 2', capacity: 2, priceMinor: 100, sortOrder: 1 })
            .returning();
        const [unit] = await getDb()
            .insert(accommodationUnits)
            .values({
                accommodationId,
                unitGroupId: group?.id ?? '',
                name: 'Aparte',
                status: 'PUBLISHED',
                firstPublishedAt: new Date('2026-01-01T00:00:00.000Z')
            })
            .returning();
        return unit?.id ?? '';
    }
});

it('blocks and frees nights in a unit, and the calendar of the panel shows whose they are', async () => {
    // One unit: the old index still refuses the same night in two units of a listing.
    const unitIds = seeded.published.slice(0, 1);
    const batch = (action: string) =>
        team('POST', 'units/occupancy/batch', {
            unitIds,
            from: NIGHT,
            to: '2099-01-11',
            action
        });
    const shown = async () => {
        const { data } = await team('GET', `occupancy?from=${NIGHT}&to=2099-01-11`);
        return (data?.occupancy as { unitId: string }[]).map(({ unitId }) => unitId);
    };

    expect((await batch('block')).status).toBe(200);
    expect(await shown()).toEqual(unitIds);
    expect(await batch('block')).toMatchObject({
        status: 409,
        error: { code: 'UNIT_DATES_TAKEN' }
    });
    expect((await batch('free')).status).toBe(200);
    expect(await shown()).toEqual([]);
});

it('a group, a unit, an area or a photo of another listing of that owner answers 404', async () => {
    const other = await seedUnits({ ownerId, drafts: 1, status: PublicationStatusEnum.DRAFT });
    const { data: area } = await team(
        'POST',
        'common-areas',
        { kind: 'POOL', name: 'Pileta' },
        other.listingId
    );
    const [unitId = ''] = other.drafts;
    const answers = [
        await team('GET', `unit-groups/${other.groupId}/media`),
        await team('PATCH', `unit-groups/${other.groupId}`, { version: 1, name: 'X' }),
        await team('DELETE', `unit-groups/${other.groupId}`),
        await team('POST', `unit-groups/${other.groupId}/units`, { count: 1 }),
        await team('POST', `unit-groups/${other.groupId}/media`, {
            url: uploadedTo(seeded.listingId, 'ajena')
        }),
        await team('PUT', `unit-groups/${other.groupId}/media/order`, {
            mediaIds: (await photosOf(other.groupId)).map(({ id }) => id)
        }),
        await team('PATCH', `units/${unitId}`, { name: 'X' }),
        await team('DELETE', `units/${unitId}`),
        await team('POST', 'units/visibility', { publish: [unitId], hide: [] }),
        await team('POST', 'units/occupancy/batch', {
            unitIds: [unitId],
            from: NIGHT,
            to: '2099-01-11',
            action: 'block'
        }),
        await team('PATCH', `common-areas/${area?.id}`, { name: 'X' }),
        await team('DELETE', `common-areas/${area?.id}`)
    ];

    expect(answers.map(({ status }) => status)).toEqual(answers.map(() => 404));
    expect(await edits()).toEqual([]);
    expect(await unitRow(unitId)).toMatchObject({ name: 'Unidad 0', deletedAt: null });
    expect(await photosOf(other.groupId)).toHaveLength(1);
});

it('the photo of an area is registered as a support edit and is never the cover (HOS-4048)', async () => {
    const { data: area } = await team('POST', 'common-areas', { kind: 'POOL', name: 'Pileta' });
    const added = await team('POST', 'media', {
        url: uploadedTo(seeded.listingId, 'pileta'),
        commonAreaId: area?.id
    });
    expect(added).toMatchObject({ status: 201 });
    expect(await edits()).toHaveLength(2);

    const { id } = added.data?.media as { id: string };
    expect(await team('PUT', `media/${id}/featured`)).toMatchObject({
        status: 422,
        error: { code: 'UNIT_PHOTO_CANNOT_BE_COVER' }
    });
    expect(await edits()).toHaveLength(2);
});

it('the last photo of a published group is neither archived nor removed from the panel', async () => {
    const [photo] = await photosOf(seeded.groupId);
    const refused = {
        status: 409,
        error: { code: 'PUBLISHED_UNIT_REQUIREMENT', details: { missing: ['photo'] } }
    };

    expect(await team('POST', `media/${photo?.id}/archive`)).toMatchObject(refused);
    expect(await team('DELETE', `media/${photo?.id}`)).toMatchObject(refused);

    expect(await photosOf(seeded.groupId)).toMatchObject([{ state: 'visible', deletedAt: null }]);
    expect(await edits()).toEqual([]);
});

describe('a common listing', () => {
    let listingId: string;
    beforeEach(async () => {
        listingId = await createListing({
            ownerId,
            destinationId: await createVerticalDestination(),
            status: PublicationStatusEnum.PUBLISHED
        });
    });

    it('has no units for the team either', async () => {
        const answers = [
            await team('GET', 'units', undefined, listingId),
            await team('GET', 'common-areas', undefined, listingId),
            await team('POST', 'common-areas', { kind: 'POOL', name: 'Pileta' }, listingId),
            await team('PUT', 'unit-noun', { unitNoun: 'CABIN' }, listingId)
        ];

        for (const answer of answers)
            expect(answer).toMatchObject({ status: 422, error: { code: 'FAMILY_HAS_NO_UNITS' } });
    });

    it('keeps its photo and occupancy routes as they were', async () => {
        const [photo] = await getDb()
            .insert(accommodationMedia)
            .values({
                accommodationId: listingId,
                url: 'https://example.test/otra.jpg',
                moderationState: 'APPROVED',
                state: 'visible',
                sortOrder: 1
            })
            .returning();
        await getDb().insert(accommodationOccupancy).values({
            accommodationId: listingId,
            date: NIGHT,
            source: OccupancySourceEnum.MANUAL,
            createdById: ownerId
        });

        const archived = await team('POST', `media/${photo?.id}/archive`, undefined, listingId);
        const restored = await team('POST', `media/${photo?.id}/restore`, undefined, listingId);
        const removed = await team('DELETE', `media/${photo?.id}`, undefined, listingId);
        const occupancy = await callTeam(app, {
            teamId,
            method: 'GET',
            path: `${listingId}/occupancy`,
            permissions: [
                PermissionEnum.ACCESS_PANEL_ADMIN,
                PermissionEnum.ACCOMMODATION_OCCUPANCY_VIEW
            ]
        });

        expect([archived, restored, removed].map(({ status }) => status)).toEqual([201, 201, 200]);
        expect(occupancy).toMatchObject({
            status: 200,
            data: { occupancy: [{ date: NIGHT, source: 'MANUAL', unitId: null }] }
        });
    });
});
