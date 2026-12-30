/**
 * What each change of the units of a listing leaves besides the change, on a real database
 * (HOS-4476): one event, the notice to the owner when support did it, and one refresh of the pages.
 * Only the refresh is replaced. `domain_event` is append-only, so its rows stay.
 */
import {
    accommodationCommonAreas,
    accommodationMedia,
    accommodations,
    asc,
    domainEventModel,
    emailOutbox,
    eq,
    users
} from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const schedule = vi.hoisted(() => vi.fn());
vi.mock('../../../src/revalidation/revalidation-init.js', () => ({
    getRevalidationService: () => ({ scheduleRevalidation: schedule })
}));

import { AccommodationService } from '../../../src/services/accommodation/accommodation.service';
import {
    AccommodationCommonAreaService,
    AccommodationUnitGroupMediaService,
    AccommodationUnitGroupService,
    AccommodationUnitService,
    UnitDeletionService
} from '../../../src/services/accommodation-unit';
import type { Actor } from '../../../src/types';
import {
    runWithAdministrativeAuthorization,
    runWithForeignEditRecord
} from '../../../src/utils/administrative-authorization';
import { createActor } from '../../factories/actorFactory';
import { createLoggerMock } from '../../utils/modelMockFactory';
import { closeServiceTestPool, getServiceTestDb } from './helpers';
import {
    cleanDeletionListings,
    type DeletionComplex,
    NOW,
    seedDeletionComplex,
    snapshot
} from './unit-deletion.fixtures';

const config = { logger: createLoggerMock() };
const groups = new AccommodationUnitGroupService(config);
const units = new AccommodationUnitService(config);
const areas = new AccommodationCommonAreaService(config);
const photos = new AccommodationUnitGroupMediaService(config);
const deletions = new UnitDeletionService(config, { now: () => NOW });
const listings = new AccommodationService(config);

let complex: DeletionComplex;
let areaId: string;
let owner: Actor;
let support: Actor;

type Answer = { readonly error?: { readonly code: string } };
type Operation = (request: {
    readonly actor: Actor;
    readonly accommodationId: string;
}) => Promise<Answer>;

/** The visible photos of a group, in order. */
async function photosOf(unitGroupId: string): Promise<string[]> {
    const rows = await getServiceTestDb()
        .select({ id: accommodationMedia.id })
        .from(accommodationMedia)
        .where(eq(accommodationMedia.unitGroupId, unitGroupId))
        .orderBy(asc(accommodationMedia.sortOrder));
    return rows.map(({ id }) => id);
}

/** Every operation that changes something guests see, and the fields its event names. */
const OPERATIONS: readonly (readonly [string, readonly string[], readonly string[], Operation])[] =
    [
        [
            'creating a group',
            ['unitGroups'],
            ['units'],
            (request) => groups.create({ ...request, data: { name: 'Para 2', unitCount: 3 } })
        ],
        [
            'changing a price',
            ['unitGroups'],
            ['units'],
            (request) =>
                groups.patch({ ...request, groupId: complex.pair, data: { version: 1, price: 99 } })
        ],
        [
            'ordering the groups',
            ['unitGroups'],
            ['units'],
            (request) => groups.reorder({ ...request, groupIds: [complex.single, complex.pair] })
        ],
        [
            'changing the word for the units',
            ['units'],
            ['units'],
            (request) => groups.setUnitNoun({ ...request, unitNoun: 'APARTMENT' })
        ],
        [
            'adding units',
            ['units'],
            ['units'],
            (request) => units.addToGroup({ ...request, groupId: complex.pair, count: 3 })
        ],
        [
            'taking a unit out of service',
            ['units'],
            ['units'],
            (request) =>
                units.patch({
                    ...request,
                    unitId: complex.coral,
                    data: { name: 'Otro', outOfService: true }
                })
        ],
        [
            'deleting a unit',
            ['units'],
            ['units'],
            (request) => deletions.deleteUnit({ ...request, unitId: complex.coral })
        ],
        [
            'deleting the last unit of a group',
            ['units', 'unitGroups', 'media'],
            ['photos', 'units'],
            (request) => deletions.deleteUnit({ ...request, unitId: complex.aromo })
        ],
        [
            'deleting a group',
            ['units', 'unitGroups', 'media'],
            ['photos', 'units'],
            (request) => deletions.deleteGroup({ ...request, groupId: complex.pair })
        ],
        [
            'adding a photo to a group',
            ['media'],
            ['photos'],
            (request) =>
                photos.add({
                    ...request,
                    groupId: complex.pair,
                    media: { url: 'https://example.test/new.jpg' },
                    maxPhotos: 10
                })
        ],
        [
            'ordering the photos of a group',
            ['media'],
            ['photos'],
            async (request) =>
                photos.reorder({
                    ...request,
                    groupId: complex.pair,
                    mediaIds: (await photosOf(complex.pair)).reverse()
                })
        ],
        [
            'creating a common area',
            ['commonAreas'],
            ['commonAreas'],
            (request) =>
                areas.create({
                    ...request,
                    data: { kind: 'BARBECUE', name: 'Quincho', isPaidExtra: false }
                })
        ],
        [
            'editing a common area',
            ['commonAreas'],
            ['commonAreas'],
            (request) => areas.patch({ ...request, areaId, data: { schedule: 'de 9 a 21' } })
        ],
        [
            'deleting a common area',
            ['commonAreas'],
            ['commonAreas'],
            (request) => areas.remove({ ...request, areaId })
        ]
    ];

const as = (actor: Actor) => ({ actor, accommodationId: complex.accommodationId });
const asAction15 = <T>(run: () => Promise<T>): Promise<T> =>
    runWithAdministrativeAuthorization({
        authorization: { action: 'ACC_15', subjectId: complex.userId },
        run
    });

const events = async () =>
    (
        await domainEventModel.findByEntity({
            entityType: 'accommodation',
            entityId: complex.accommodationId
        })
    ).map(({ eventType, actorType, actorId, changes }) => ({
        eventType,
        actorType,
        actorId,
        fields: changes.map(({ field }) => field)
    }));
const emails = async () =>
    (
        await getServiceTestDb()
            .select({ payload: emailOutbox.payload })
            .from(emailOutbox)
            .where(eq(emailOutbox.recipientUserId, complex.userId))
    ).map(({ payload }) => (payload as { readonly parts?: readonly string[] }).parts);

beforeEach(async () => {
    schedule.mockReset();
    complex = await seedDeletionComplex();
    const { accommodationId, pair } = complex;
    const db = getServiceTestDb();
    await db.insert(accommodationMedia).values({
        accommodationId,
        url: 'https://example.test/second.jpg',
        moderationState: 'APPROVED',
        unitGroupId: pair,
        sortOrder: 2
    });
    const [area] = await db
        .insert(accommodationCommonAreas)
        .values({ accommodationId, kind: 'POOL', name: 'Pileta' })
        .returning();
    areaId = area?.id ?? '';
    const [admin] = await db
        .insert(users)
        .values({ email: `hos4476-${crypto.randomUUID()}@example.com`, displayName: 'Soporte' })
        .returning();
    owner = createActor({
        id: complex.userId,
        permissions: [PermissionEnum.ACCOMMODATION_UPDATE_OWN]
    });
    support = createActor({
        id: admin?.id,
        permissions: [PermissionEnum.LISTING_FOREIGN_CONTENT_EDIT]
    });
});
afterEach(async () => {
    vi.restoreAllMocks();
    const db = getServiceTestDb();
    await db.delete(emailOutbox).where(eq(emailOutbox.recipientUserId, complex.userId));
    await cleanDeletionListings();
    await db.delete(users).where(eq(users.id, support.id));
});
afterAll(closeServiceTestPool);

describe.each(OPERATIONS)('%s', (_name, fields, parts, operation) => {
    it('by support: one refresh, one event and the notice to the owner (AC-8.11, AC-19.2)', async () => {
        expect((await asAction15(() => operation(as(support)))).error).toBeUndefined();

        expect(schedule).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({
                entityType: 'accommodation',
                id: complex.accommodationId,
                slug: expect.any(String),
                destinationSlug: expect.any(String)
            })
        );
        expect(await events()).toEqual([
            { eventType: 'listing.edited', actorType: 'admin', actorId: support.id, fields }
        ]);
        expect(await emails()).toEqual([parts]);
    });

    it('by the owner of a draft: an act of the owner, no notice and no refresh', async () => {
        await getServiceTestDb()
            .update(accommodations)
            .set({ publicationStatus: 'DRAFT' })
            .where(eq(accommodations.id, complex.accommodationId));

        expect((await operation(as(owner))).error).toBeUndefined();

        expect(schedule).not.toHaveBeenCalled();
        expect(await events()).toMatchObject([{ actorType: 'owner', actorId: owner.id, fields }]);
        expect(await emails()).toEqual([]);
    });

    it('rolled back: nothing is left and nothing is refreshed', async () => {
        const before = await snapshot(complex.accommodationId);
        const insert = domainEventModel.insert.bind(domainEventModel);
        vi.spyOn(domainEventModel, 'insert').mockImplementationOnce(async (input) => {
            await insert(input);
            throw new Error('after writing the event');
        });

        await expect(asAction15(() => operation(as(support)))).rejects.toThrow(
            'after writing the event'
        );

        expect(await snapshot(complex.accommodationId)).toEqual(before);
        expect(await events()).toEqual([]);
        expect(await emails()).toEqual([]);
        expect(schedule).not.toHaveBeenCalled();
    });
});

describe('what is not an edit of the listing', () => {
    it.each<readonly [string, Operation]>([
        [
            'a unit as it was',
            (request) =>
                units.patch({ ...request, unitId: complex.coral, data: { outOfService: false } })
        ],
        [
            'a group as it was',
            (request) =>
                groups.patch({
                    ...request,
                    groupId: complex.pair,
                    data: { version: 1, name: 'Para 4', capacity: 4 }
                })
        ],
        [
            'the groups in the order they had',
            (request) => groups.reorder({ ...request, groupIds: [complex.pair, complex.single] })
        ],
        ['the same word', (request) => groups.setUnitNoun({ ...request, unitNoun: 'CABIN' })],
        [
            'an area as it was',
            (request) =>
                areas.patch({
                    ...request,
                    areaId,
                    data: { name: 'Pileta', description: '', schedule: null }
                })
        ]
    ])('%s: no refresh and no event', async (_name, operation) => {
        expect((await asAction15(() => operation(as(support)))).error).toBeUndefined();

        expect(schedule).not.toHaveBeenCalled();
        expect(await events()).toEqual([]);
        expect(await emails()).toEqual([]);
    });

    it('an area as it was is not written', async () => {
        const read = () =>
            getServiceTestDb()
                .select()
                .from(accommodationCommonAreas)
                .where(eq(accommodationCommonAreas.id, areaId));
        const before = await read();
        await areas.patch({ ...as(owner), areaId, data: { name: 'Pileta', kind: 'POOL' } });
        expect(await read()).toEqual(before);
    });

    it('a refused change', async () => {
        await units.patch({
            ...as(owner),
            unitId: complex.aromo,
            data: { outOfService: true }
        });
        await units.patch({ ...as(owner), unitId: complex.ceibo, data: { outOfService: true } });
        schedule.mockClear();
        const before = await events();

        const { error } = await deletions.deleteUnit({ ...as(owner), unitId: complex.coral });

        expect(error?.code).toBe('LAST_OPERATIVE_UNIT');
        expect(schedule).not.toHaveBeenCalled();
        expect(await events()).toEqual(before);
    });
});

it('AC-19.2: support renames a unit: the event and the notice, and no refresh', async () => {
    const { error } = await asAction15(() =>
        units.patch({ ...as(support), unitId: complex.coral, data: { name: 'Jacarandá' } })
    );

    expect(error).toBeUndefined();
    expect(schedule).not.toHaveBeenCalled();
    expect(await events()).toEqual([
        {
            eventType: 'listing.edited',
            actorType: 'admin',
            actorId: support.id,
            fields: ['units']
        }
    ]);
    expect(await emails()).toEqual([['units']]);
});

it('m1: a group without photos is deleted without naming them', async () => {
    await getServiceTestDb()
        .delete(accommodationMedia)
        .where(eq(accommodationMedia.unitGroupId, complex.pair));

    await deletions.deleteGroup({ ...as(owner), groupId: complex.pair });

    expect(await events()).toMatchObject([{ fields: ['units', 'unitGroups'] }]);
});

it('support on the website leaves the event alone, as in a common listing', async () => {
    const actor = createActor({
        id: support.id,
        permissions: [
            PermissionEnum.LISTING_FOREIGN_CONTENT_EDIT,
            PermissionEnum.ACCOMMODATION_UPDATE_ANY
        ]
    });
    const { error } = await runWithForeignEditRecord({
        subjectId: complex.userId,
        run: () => units.addToGroup({ ...as(actor), groupId: complex.pair, count: 1 })
    });

    expect(error).toBeUndefined();
    expect(await events()).toMatchObject([
        { actorType: 'admin', actorId: support.id, fields: ['units'] }
    ]);
    expect(await emails()).toEqual([]);
});

describe('the photos every listing has', () => {
    it.each<readonly [string, () => Promise<Answer>]>([
        [
            'adding one of a common area',
            () =>
                listings.addMedia(owner, {
                    accommodationId: complex.accommodationId,
                    media: { url: 'https://example.test/pool.jpg', commonAreaId: areaId }
                })
        ],
        [
            'removing one of a group',
            async () =>
                listings.removeMedia(owner, {
                    accommodationId: complex.accommodationId,
                    mediaId: (await photosOf(complex.pair))[0] ?? ''
                })
        ]
    ])('%s: one refresh and one event', async (_name, operation) => {
        expect((await operation()).error).toBeUndefined();

        expect(schedule).toHaveBeenCalledTimes(1);
        expect(await events()).toMatchObject([{ actorType: 'owner', fields: ['media'] }]);
    });
});
